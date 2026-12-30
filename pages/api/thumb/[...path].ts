import type { NextApiRequest, NextApiResponse } from "next";
import { failureStatus, limiter, segmentsAfter, sessionOf } from "@/lib/api";
import { embeddedThumbnail, exifOrientation, EXIF_HEAD_BYTES, withOrientation } from "@/lib/exif";
import { isJpeg, previewKind } from "@/lib/preview";
import { openFile, statFile } from "@/lib/smb";
import { cacheKey, thumbCache } from "@/lib/thumb-cache";
import { ffmpegAvailable, makeThumbnail } from "@/lib/thumbnailer";

// Serves a small preview of a photo or video for the file list.
//
// For a JPEG that carries the camera's own preview, those bytes are handed
// over as they are. For everything else ffmpeg, when it is installed, draws
// one: a scaled-down copy of the picture, or a frame of the video. Previews
// are kept in a cache on this machine so each is made once.
//
// This is the only place the server decodes or resizes anything, and it never
// touches what is opened or downloaded; that is the file endpoint's job.

const ROUTE_PREFIX = "/api/thumb/";

/** ffmpeg loads a picture whole; beyond this it is not worth it for a list preview. */
const MAX_IMAGE_BYTES = 64 * 1024 * 1024;

// A screenful of files asks for many previews at once. Reads share the
// session's one connection with whatever is playing, and each ffmpeg run
// takes a processor core, so only a few of either happen at a time.
const readQueue = limiter(4);
const drawQueue = limiter(3);

const SECURITY_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy": "sandbox; default-src 'none'",
};

type Outcome =
  | { preview: Buffer }
  /** The file has no preview and cannot be given one. */
  | { preview: null; lasting: boolean };

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.setHeader("Allow", "GET, HEAD");
    res.status(405).end();
    return;
  }

  const session = sessionOf(req);
  if (!session) {
    res.status(401).send("Not connected.");
    return;
  }

  const segments = segmentsAfter(req.url ?? "", ROUTE_PREFIX);
  if (!segments || segments.length < 2) {
    res.status(404).send("Not found.");
    return;
  }

  // The list puts the file's size and date in `v`, so an answer for one `v`
  // never changes and the browser need not ask again.
  const versioned = typeof req.query.v === "string" && req.query.v.length > 0;
  for (const [key, value] of Object.entries(SECURITY_HEADERS)) res.setHeader(key, value);

  const none = (lasting: boolean) => {
    // "Not now" (ffmpeg is missing) is asked again sooner than "never".
    const seconds = lasting ? 86400 : 300;
    res.setHeader("Cache-Control", versioned ? `private, max-age=${seconds}` : "private, no-cache");
    res.status(404).send("No preview.");
  };

  const name = segments[segments.length - 1];
  const kind = previewKind(name);
  if (!kind) {
    none(true);
    return;
  }

  // The browser gives up on previews it no longer needs (the folder was left,
  // the row scrolled away); work that has not started by then is skipped.
  let wanted = true;
  res.on("close", () => {
    if (!res.writableEnded) wanted = false;
  });

  try {
    // Asking the share about the file with this session's own sign-in is what
    // decides whether its preview may be seen, cached or not.
    const info = await statFile(session, segments);
    const cache = thumbCache();
    const key = cacheKey({
      host: session.host,
      port: session.port,
      segments,
      size: info.size,
      mtime: info.mtime.getTime(),
    });

    const make = async (): Promise<Outcome | "skipped"> => {
      let orientation: number | undefined;
      if (isJpeg(name)) {
        const head = await readQueue(async () => {
          if (!wanted) return null;
          const file = await openFile(session, segments);
          try {
            return await file.read(0, EXIF_HEAD_BYTES);
          } finally {
            await file.close();
          }
        });
        if (!head) return "skipped";
        const embedded = embeddedThumbnail(head);
        if (embedded) return { preview: withOrientation(embedded.data, embedded.orientation) };
        orientation = exifOrientation(head);
      }

      if (!(await ffmpegAvailable())) return { preview: null, lasting: false };
      if (kind === "image" && info.size > MAX_IMAGE_BYTES) return { preview: null, lasting: true };

      const drawn = await drawQueue(async () =>
        wanted ? makeThumbnail({ credentials: session, segments, size: info.size }, { kind, orientation }) : "skipped",
      );
      if (drawn === "skipped") return "skipped";
      return drawn ? { preview: drawn } : { preview: null, lasting: true };
    };

    const cached = await cache.get(key);
    let outcome: Outcome | "skipped";
    if (cached === "none") outcome = { preview: null, lasting: true };
    else if (cached) outcome = { preview: cached };
    else {
      outcome = await make();
      // What was learned is kept, except "ffmpeg is not installed", which can change.
      if (outcome !== "skipped" && (outcome.preview || outcome.lasting)) await cache.put(key, outcome.preview);
    }

    if (outcome === "skipped" || !wanted) {
      if (!res.writableEnded) res.status(503).end();
      return;
    }
    if (!outcome.preview) {
      none(outcome.lasting);
      return;
    }

    res.setHeader("Content-Type", "image/jpeg");
    res.setHeader("Content-Length", outcome.preview.length);
    res.setHeader(
      "Cache-Control",
      versioned ? "private, max-age=31536000, immutable, no-transform" : "private, no-cache, no-transform",
    );
    res.status(200).end(req.method === "HEAD" ? undefined : outcome.preview);
  } catch (err) {
    const failure = failureStatus(err);
    res.setHeader("Cache-Control", "no-store");
    res.status(failure.status).send(failure.message);
  }
}
