import type { NextApiRequest, NextApiResponse } from "next";
import { failureStatus, limiter, segmentsAfter, sessionOf } from "@/lib/api";
import { embeddedThumbnail, EXIF_HEAD_BYTES, withOrientation } from "@/lib/exif";
import { extensionOf } from "@/lib/media";
import { openFile } from "@/lib/smb";

// Serves the small preview a camera stored inside a JPEG. The server never
// decodes, resizes or re-encodes a picture: it reads the start of the file
// and hands over the preview bytes that are already there. Photos without one
// answer 404 and the list shows something else.

const ROUTE_PREFIX = "/api/thumb/";
const JPEG_EXTENSIONS = new Set(["jpg", "jpeg", "jfif"]);

// A screenful of photos asks for many previews at once. They share the
// session's one connection with whatever video is playing, so only a few are
// read at a time.
const queue = limiter(4);

const SECURITY_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy": "sandbox; default-src 'none'",
};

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

  if (!JPEG_EXTENSIONS.has(extensionOf(segments[segments.length - 1]))) {
    res.setHeader("Cache-Control", versioned ? "private, max-age=86400" : "private, no-cache");
    res.status(404).send("No preview.");
    return;
  }

  try {
    const thumbnail = await queue(async () => {
      const file = await openFile(session, segments);
      try {
        return embeddedThumbnail(await file.read(0, EXIF_HEAD_BYTES));
      } finally {
        await file.close();
      }
    });

    if (!thumbnail) {
      res.setHeader("Cache-Control", versioned ? "private, max-age=86400" : "private, no-cache");
      res.status(404).send("No preview.");
      return;
    }

    const body = withOrientation(thumbnail.data, thumbnail.orientation);
    res.setHeader("Content-Type", "image/jpeg");
    res.setHeader("Content-Length", body.length);
    res.setHeader(
      "Cache-Control",
      versioned ? "private, max-age=31536000, immutable, no-transform" : "private, no-cache, no-transform",
    );
    res.status(200).end(req.method === "HEAD" ? undefined : body);
  } catch (err) {
    const failure = failureStatus(err);
    res.setHeader("Cache-Control", "no-store");
    res.status(failure.status).send(failure.message);
  }
}
