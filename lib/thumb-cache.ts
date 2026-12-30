import { createHash, randomBytes } from "node:crypto";
import { mkdir, readdir, readFile, rename, rm, stat, utimes, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Segments } from "./paths";

/**
 * Keeps the small list previews the server makes, so each is made once.
 * Only previews are kept here; the photos and videos themselves are never
 * stored on this machine.
 *
 * An entry is one file, named after a hash of which file on which server it
 * shows, and that file's size and date. A changed file therefore gets a new
 * entry, and the old one is removed in time as the least recently used.
 */

/** Bump to set aside every preview made by an older version. */
const FORMAT = 1;

/** How long "this file has no preview" is believed before trying again. */
const NONE_LIFETIME_MS = 24 * 60 * 60 * 1000;

/** What a tiny file costs on disk; keeps empty markers from piling up unnoticed. */
const MIN_ENTRY_BYTES = 4096;

export type ThumbIdentity = {
  host: string;
  port: number;
  segments: Segments;
  size: number;
  /** Last modified, in milliseconds. */
  mtime: number;
};

/**
 * The name a file's preview is kept under. It does not include who asked:
 * whether someone may see a preview is checked against the share every time.
 */
export function cacheKey(identity: ThumbIdentity): string {
  const { host, port, segments, size, mtime } = identity;
  return createHash("sha256")
    .update(JSON.stringify([FORMAT, host.toLowerCase(), port, segments, size, mtime]))
    .digest("hex");
}

export type ThumbCache = {
  /** The preview, `"none"` when the file is known to have none, or `null` when nothing is known. */
  get(key: string): Promise<Buffer | "none" | null>;
  /** Stores a preview, or with `null` the fact that none could be made. */
  put(key: string, data: Buffer | null): Promise<void>;
};

type Options = { dir: string; maxBytes: number; now?: () => number };

export function createThumbCache({ dir, maxBytes, now = Date.now }: Options): ThumbCache {
  // The folder is chosen when the app runs, so the bundler is told not to
  // look for files to package behind these paths.
  const fileOf = (key: string, kind: "jpg" | "none") =>
    path.join(/* turbopackIgnore: true */ dir, key.slice(0, 2), `${key}.${kind}`);

  /** Bytes in use: counted from disk once, then kept up to date. */
  let total = 0;
  let counted: Promise<void> | undefined;
  let trimming: Promise<void> | undefined;

  type Stored = { file: string; bytes: number; used: number };

  async function scan(): Promise<Stored[]> {
    const stored: Stored[] = [];
    let groups: string[];
    try {
      groups = await readdir(dir);
    } catch {
      return stored;
    }
    for (const group of groups) {
      let names: string[];
      try {
        names = await readdir(path.join(dir, group));
      } catch {
        continue;
      }
      for (const name of names) {
        const file = path.join(dir, group, name);
        try {
          const info = await stat(file);
          if (!info.isFile()) continue;
          // A leftover from a write that was cut short.
          if (name.endsWith(".tmp") && now() - info.mtimeMs > 60_000) {
            await rm(file, { force: true });
            continue;
          }
          stored.push({ file, bytes: Math.max(info.size, MIN_ENTRY_BYTES), used: info.mtimeMs });
        } catch {
          // Removed meanwhile.
        }
      }
    }
    return stored;
  }

  const count = (stored: Stored[]) => stored.reduce((sum, entry) => sum + entry.bytes, 0);

  /** Removes the least recently used previews until there is room again. */
  async function trim(): Promise<void> {
    const stored = await scan();
    let bytes = count(stored);
    const goal = maxBytes * 0.9;
    stored.sort((a, b) => a.used - b.used);
    for (const entry of stored) {
      if (bytes <= goal) break;
      await rm(entry.file, { force: true });
      bytes -= entry.bytes;
    }
    total = bytes;
  }

  async function grew(bytes: number): Promise<void> {
    if (!counted) {
      // The first count already includes the file that was just written.
      counted = scan().then((stored) => {
        total = count(stored);
      });
      await counted;
    } else {
      await counted;
      total += bytes;
    }
    if (total > maxBytes) {
      // The trim recounts from disk, which also corrects any drift.
      trimming ??= trim().finally(() => (trimming = undefined));
      await trimming;
    }
  }

  return {
    async get(key) {
      if (maxBytes <= 0) return null;
      const file = fileOf(key, "jpg");
      try {
        const data = await readFile(file);
        // Marks it as recently used. Not worth failing a request over.
        const at = new Date(now());
        utimes(file, at, at).catch(() => {});
        return data;
      } catch {
        // Not stored.
      }
      try {
        const marker = await stat(fileOf(key, "none"));
        if (now() - marker.mtimeMs < NONE_LIFETIME_MS) return "none";
      } catch {
        // No marker either.
      }
      return null;
    },

    async put(key, data) {
      if (maxBytes <= 0) return;
      const file = fileOf(key, data ? "jpg" : "none");
      const body = data ?? Buffer.alloc(0);
      const temporary = `${file}.${randomBytes(6).toString("hex")}.tmp`;
      try {
        // Only the account running the app may read the previews.
        await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
        await writeFile(temporary, body, { mode: 0o600 });
        // A reader sees the old state or the whole new file, never half of one.
        await rename(temporary, file);
        const at = new Date(now());
        await utimes(file, at, at).catch(() => {});
        await grew(Math.max(body.length, MIN_ENTRY_BYTES));
      } catch (err) {
        await rm(temporary, { force: true }).catch(() => {});
        // A full or read-only disk must not break browsing; the preview is simply made again next time.
        console.error("Could not store a preview", err);
      }
    },
  };
}

const globals = globalThis as typeof globalThis & { __smbxThumbCache?: { id: string; cache: ThumbCache } };

/**
 * The cache the app uses. `THUMB_CACHE_DIR` moves it (default `.data/thumbs`);
 * `THUMB_CACHE_MAX_MB` sets how much it may hold (default 500), and 0 keeps
 * nothing at all.
 */
export function thumbCache(): ThumbCache {
  const dir = process.env.THUMB_CACHE_DIR || path.join(process.cwd(), ".data", "thumbs");
  const megabytes = Number(process.env.THUMB_CACHE_MAX_MB ?? 500);
  const maxBytes = Number.isFinite(megabytes) && megabytes >= 0 ? megabytes * 1024 * 1024 : 500 * 1024 * 1024;
  const id = `${dir}\0${maxBytes}`;
  if (globals.__smbxThumbCache?.id !== id) {
    globals.__smbxThumbCache = { id, cache: createThumbCache({ dir, maxBytes }) };
  }
  return globals.__smbxThumbCache.cache;
}
