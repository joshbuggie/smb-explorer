import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { pipeline } from "node:stream/promises";
import { fileStream } from "./file-stream";
import { parseRange } from "./range";
import type { Credentials } from "./session-cookie";
import { openFile } from "./smb";

/**
 * Makes a small JPEG of a photo or of a frame of a video, for the file list,
 * with ffmpeg. This is the one place the server decodes and resizes media,
 * and it is only ever for these previews: what is opened or downloaded is
 * always the file as it is on the share.
 *
 * ffmpeg is optional. Without it, lists fall back to the previews cameras
 * store inside their photos.
 */

/** Longest side of a preview, in pixels: enough for a grid tile on a phone screen. */
export const THUMB_SIZE = 400;

/** How long ffmpeg may take over one file before it is stopped. */
const TIME_LIMIT_MS = 30_000;

/** A preview larger than this means something went wrong. */
const MAX_OUTPUT_BYTES = 2 * 1024 * 1024;

/**
 * The containers ffmpeg may open. A file is whatever its bytes say, not what
 * its name says, and some formats (playlists, edit lists) are instructions to
 * go and read other addresses. Those are left off, so a file on a share
 * cannot send this server elsewhere.
 */
const FORMATS = [
  "mov", "matroska", "avi", "mpegts", "mpeg", "flv", "asf", "ogg", "m4v", "rm", "wtv",
  "mjpeg", "image2", "jpeg_pipe", "png_pipe", "apng", "webp_pipe", "gif", "gif_pipe",
  "bmp_pipe", "tiff_pipe", "jpegxl_pipe",
].join(",");

/** Refuses pictures of absurd dimensions before memory is set aside for them. */
const MAX_PIXELS = 200_000_000;

const ffmpegPath = () => process.env.FFMPEG_PATH || "ffmpeg";

/** ffmpeg gets nothing of this process's environment but what it needs to start. */
const childEnv = (): NodeJS.ProcessEnv => ({ PATH: process.env.PATH ?? "", NODE_ENV: process.env.NODE_ENV });

const globals = globalThis as typeof globalThis & {
  __smbxFfmpeg?: { path: string; at: number; found: Promise<boolean> };
  __smbxThumbSource?: { sources: Map<string, Source>; port?: Promise<number> };
};

/** Whether ffmpeg can be run. A "no" is asked again after a minute, so installing it needs no restart. */
export function ffmpegAvailable(): Promise<boolean> {
  const path = ffmpegPath();
  const known = globals.__smbxFfmpeg;
  if (known && known.path === path) {
    const fresh = Date.now() - known.at < 60_000;
    if (fresh) return known.found;
  }
  const entry = {
    path,
    at: Date.now(),
    found: new Promise<boolean>((resolve) => {
      // A program on the machine, not a file of this project to package with it.
      const child = spawn(/* turbopackIgnore: true */ path, ["-version"], { stdio: "ignore", env: childEnv() });
      child.once("error", () => resolve(false));
      child.once("exit", (code) => resolve(code === 0));
    }),
  };
  globals.__smbxFfmpeg = entry;
  // Once found it stays found; only a "no" is worth asking again.
  void entry.found.then((found) => {
    if (found) entry.at = Number.MAX_SAFE_INTEGER;
  });
  return entry.found;
}

/**
 * The filter that turns a picture the way its EXIF orientation (1 to 8) asks,
 * or `null` when it is upright already.
 */
export function orientationFilter(orientation: number): string | null {
  switch (orientation) {
    case 2:
      return "hflip";
    case 3:
      return "hflip,vflip";
    case 4:
      return "vflip";
    case 5:
      return "transpose=cclock_flip";
    case 6:
      return "transpose=clock";
    case 7:
      return "transpose=clock_flip";
    case 8:
      return "transpose=cclock";
    default:
      return null;
  }
}

export type ThumbJob = {
  kind: "image" | "video";
  /**
   * For JPEGs: the EXIF orientation, which is then applied here. ffmpeg
   * versions differ on whether they do this themselves, so it is not left to
   * them. Leave out for other files; ffmpeg's own handling of rotation (which
   * phone videos rely on) is used.
   */
  orientation?: number;
  /** For videos: where to take the frame, in seconds. */
  at?: number;
};

/** The arguments for one ffmpeg run that reads `url` and writes a JPEG to its standard output. */
export function ffmpegArguments(url: string, job: ThumbJob): string[] {
  const filters: string[] = [];
  const turn = job.orientation === undefined ? null : orientationFilter(job.orientation);
  if (turn) filters.push(turn);
  // Fit inside the square without stretching, and never enlarge.
  filters.push(
    `scale='min(${THUMB_SIZE},iw)':'min(${THUMB_SIZE},ih)':force_original_aspect_ratio=decrease:force_divisible_by=2`,
  );
  return [
    "-hide_banner",
    "-loglevel", "error",
    "-nostdin",
    "-threads", "1",
    // ffmpeg may read from this server's own loopback address and nothing else.
    "-protocol_whitelist", "http,tcp",
    "-format_whitelist", FORMATS,
    "-max_pixels", String(MAX_PIXELS),
    ...(job.orientation === undefined ? [] : ["-noautorotate"]),
    ...(job.kind === "video" && job.at ? ["-ss", String(job.at)] : []),
    "-i", url,
    "-map", "0:v:0",
    "-an", "-sn", "-dn",
    "-frames:v", "1",
    "-vf", filters.join(","),
    "-q:v", "5",
    "-f", "image2pipe",
    "-c:v", "mjpeg",
    "pipe:1",
  ];
}

function runFfmpeg(args: string[]): Promise<Buffer | null> {
  return new Promise((resolve) => {
    const child = spawn(/* turbopackIgnore: true */ ffmpegPath(), args, {
      stdio: ["ignore", "pipe", "ignore"],
      env: childEnv(),
    });
    const chunks: Buffer[] = [];
    let size = 0;
    let settled = false;
    const finish = (result: Buffer | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      finish(null);
    }, TIME_LIMIT_MS);
    child.stdout.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_OUTPUT_BYTES) {
        child.kill("SIGKILL");
        finish(null);
        return;
      }
      chunks.push(chunk);
    });
    child.once("error", () => finish(null));
    child.once("close", (code) => {
      const output = Buffer.concat(chunks);
      const isJpeg = output.length > 100 && output[0] === 0xff && output[1] === 0xd8;
      finish(code === 0 && isJpeg ? output : null);
    });
  });
}

// ffmpeg has to move about inside a file (a video's index is often at its
// end), and it cannot speak SMB with the session's sign-in. So for the length
// of one job, the file is offered to it at a one-time address on this
// machine's loopback interface, which answers range requests from the share.

type Source = { credentials: Credentials; segments: string[]; size: number };

function sourceState() {
  globals.__smbxThumbSource ??= { sources: new Map() };
  return globals.__smbxThumbSource;
}

async function serveSource(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  const source = sourceState().sources.get((req.url ?? "").slice(1));
  if (!source || (req.method !== "GET" && req.method !== "HEAD")) {
    res.writeHead(404).end();
    return;
  }
  const range = parseRange(req.headers.range, source.size);
  if (range === "unsatisfiable") {
    res.writeHead(416, { "Content-Range": `bytes */${source.size}` }).end();
    return;
  }
  const start = range?.start ?? 0;
  const end = range?.end ?? source.size - 1;
  const headers: Record<string, string | number> = {
    "Content-Type": "application/octet-stream",
    "Content-Length": end - start + 1,
    "Accept-Ranges": "bytes",
  };
  if (range) headers["Content-Range"] = `bytes ${start}-${end}/${source.size}`;
  if (req.method === "HEAD" || end < start) {
    res.writeHead(range ? 206 : 200, headers).end();
    return;
  }
  try {
    const file = await openFile(source.credentials, source.segments);
    res.writeHead(range ? 206 : 200, headers);
    // ffmpeg hangs up as soon as it has its frame; that ends the stream and closes the file.
    await pipeline(fileStream(file, start, end), res);
  } catch {
    if (!res.headersSent) res.writeHead(502);
    res.destroy();
  }
}

function sourcePort(): Promise<number> {
  const state = sourceState();
  state.port ??= new Promise<number>((resolve, reject) => {
    const server = http.createServer((req, res) => void serveSource(req, res));
    server.once("error", reject);
    // Loopback only: nothing outside this machine can reach it.
    server.listen(0, "127.0.0.1", () => {
      // It must not keep the app running by itself.
      server.unref();
      resolve((server.address() as AddressInfo).port);
    });
  });
  return state.port;
}

async function withSource<T>(source: Source, task: (url: string) => Promise<T>): Promise<T> {
  const port = await sourcePort();
  const token = randomBytes(24).toString("hex");
  const { sources } = sourceState();
  sources.set(token, source);
  try {
    return await task(`http://127.0.0.1:${port}/${token}`);
  } finally {
    sources.delete(token);
  }
}

/** Seconds into a video to look for a frame: past the black or blurry start most have. */
const VIDEO_FRAME_AT = 2;

/**
 * Makes the preview of one file on a share. Resolves to `null` when ffmpeg
 * cannot read the file.
 */
export function makeThumbnail(
  source: Source,
  job: Pick<ThumbJob, "kind" | "orientation">,
): Promise<Buffer | null> {
  return withSource(source, async (url) => {
    if (job.kind === "image") return runFfmpeg(ffmpegArguments(url, job));
    // A clip shorter than that has no frame there; take its first one.
    return (
      (await runFfmpeg(ffmpegArguments(url, { ...job, at: VIDEO_FRAME_AT }))) ??
      (await runFfmpeg(ffmpegArguments(url, { ...job, at: 0 })))
    );
  });
}
