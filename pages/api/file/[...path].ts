import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { NextApiRequest, NextApiResponse } from "next";
import { mediaType } from "@/lib/media";
import { decodeSegments } from "@/lib/paths";
import { COOKIE_NAME, unseal } from "@/lib/session-cookie";
import { openFile, SmbFailure, statFile, type FileInfo, type OpenFile } from "@/lib/smb";

// This endpoint lives in the Pages Router on purpose. App Router route
// handlers drop the Content-Length header from every response and send the
// body chunked; media players and download progress need the real length, so
// the response is written straight to the Node socket here.
export const config = {
  api: {
    bodyParser: false,
    // Files are streamed, however large they are.
    responseLimit: false,
  },
};

const ROUTE_PREFIX = "/api/file/";

/** Bytes requested from the share per read; the SMB client splits this into pipelined requests. */
const READ_SIZE = 2 * 1024 * 1024;

type ByteRange = { start: number; end: number };

/**
 * Parses a single-range `Range` header. Returns `null` to serve the whole
 * file, or `"unsatisfiable"` when the range lies outside it.
 */
function parseRange(header: string | undefined, size: number): ByteRange | null | "unsatisfiable" {
  if (!header) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match || (match[1] === "" && match[2] === "")) return null;

  if (match[1] === "") {
    const suffix = Number(match[2]);
    if (suffix === 0 || size === 0) return "unsatisfiable";
    return { start: Math.max(0, size - suffix), end: size - 1 };
  }

  const start = Number(match[1]);
  const end = match[2] === "" ? size - 1 : Math.min(Number(match[2]), size - 1);
  if (!Number.isSafeInteger(start) || start >= size || end < start) return "unsatisfiable";
  return { start, end };
}

function etagOf(info: FileInfo): string {
  return `W/"${info.size.toString(16)}-${info.mtime.getTime().toString(16)}"`;
}

function fileHeaders(name: string, info: FileInfo, download: boolean): Record<string, string> {
  const type = mediaType(name);
  const headers: Record<string, string> = {
    // Anything that is not a known media type is handed over as a download,
    // never rendered, so a file on the share cannot run script in this origin.
    "Content-Type": type ?? "application/octet-stream",
    "Content-Disposition": `${download || !type ? "attachment" : "inline"}; filename*=UTF-8''${encodeURIComponent(name)}`,
    "Accept-Ranges": "bytes",
    // no-transform: the bytes on the share are the bytes delivered. It also
    // keeps Next.js from gzip-compressing the response.
    "Cache-Control": "private, no-cache, no-transform",
    ETag: etagOf(info),
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy":
      "sandbox; default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'",
  };
  if (info.mtime.getTime() > 0) headers["Last-Modified"] = info.mtime.toUTCString();
  return headers;
}

function failureStatus(err: unknown): { status: number; message: string } {
  if (err instanceof SmbFailure) {
    const status =
      err.kind === "not-found" || err.kind === "is-a-folder" || err.kind === "not-a-folder"
        ? 404
        : err.kind === "denied"
          ? 403
          : err.kind === "auth"
            ? 401
            : 502;
    return { status, message: err.message };
  }
  console.error("File request failed", err);
  return { status: 500, message: "The file could not be read." };
}

/** The share path named by the request URL, decoded exactly once from its raw form. */
function segmentsOf(url: string): string[] | null {
  const pathname = url.split("?", 1)[0];
  if (!pathname.startsWith(ROUTE_PREFIX)) return null;
  const segments = decodeSegments(pathname.slice(ROUTE_PREFIX.length).split("/").filter(Boolean));
  return segments && segments.length >= 2 ? segments : null;
}

/** A stream over `[start, end]` of an open file. Destroying it closes the file. */
function fileStream(file: OpenFile, start: number, end: number): Readable {
  let position = start;
  return new Readable({
    highWaterMark: READ_SIZE,
    read() {
      if (position > end) {
        this.push(null);
        return;
      }
      file.read(position, Math.min(READ_SIZE, end - position + 1)).then(
        (chunk) => {
          if (chunk.length === 0) {
            this.destroy(new Error("The file shrank while it was being served."));
            return;
          }
          position += chunk.length;
          this.push(chunk);
        },
        (err) => this.destroy(err),
      );
    },
    destroy(err, done) {
      file.close().finally(() => done(err));
    },
  });
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.setHeader("Allow", "GET, HEAD");
    res.status(405).end();
    return;
  }

  const cookie = req.cookies[COOKIE_NAME];
  const session = cookie ? unseal(cookie) : null;
  if (!session) {
    res.status(401).send("Not connected.");
    return;
  }

  const segments = segmentsOf(req.url ?? "");
  if (!segments) {
    res.status(404).send("Not found.");
    return;
  }

  const name = segments[segments.length - 1];
  const download = "download" in req.query;

  let info: FileInfo;
  let file: OpenFile | null = null;
  let status = 200;
  let start = 0;
  let end = -1;
  try {
    info = await statFile(session, segments);
    const headers = fileHeaders(name, info, download);
    for (const [key, value] of Object.entries(headers)) res.setHeader(key, value);

    if (req.headers["if-none-match"] === headers.ETag) {
      res.status(304).end();
      return;
    }

    // A range is only honoured when it was computed against this version of the file.
    const ifRange = req.headers["if-range"];
    const rangeHeader =
      ifRange && ifRange !== headers.ETag && ifRange !== headers["Last-Modified"]
        ? undefined
        : req.headers.range;

    const range = parseRange(rangeHeader, info.size);
    if (range === "unsatisfiable") {
      res.setHeader("Content-Range", `bytes */${info.size}`);
      res.status(416).end();
      return;
    }

    start = range?.start ?? 0;
    end = range?.end ?? info.size - 1;
    res.setHeader("Content-Length", end - start + 1);
    if (range) {
      status = 206;
      res.setHeader("Content-Range", `bytes ${start}-${end}/${info.size}`);
    }

    if (req.method === "HEAD" || end < start) {
      res.status(status).end();
      return;
    }
    file = await openFile(session, segments);
  } catch (err) {
    const failure = failureStatus(err);
    for (const header of res.getHeaderNames()) res.removeHeader(header);
    res.status(failure.status).send(failure.message);
    return;
  }

  res.status(status);
  try {
    // Ends when the range is sent, or when the browser stops reading (a seek,
    // a closed tab, a skipped photo); either way the stream is destroyed and
    // the file handle on the share is released.
    await pipeline(fileStream(file, start, end), res);
  } catch {
    // The headers are already out, so the only honest signal left is to cut
    // the connection short of the promised length.
    res.destroy();
  }
}
