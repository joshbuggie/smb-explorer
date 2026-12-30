import { mkdtemp, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cacheKey, createThumbCache, type ThumbIdentity } from "@/lib/thumb-cache";

const identity: ThumbIdentity = {
  host: "nas.local",
  port: 445,
  segments: ["Media", "Videos", "clip.mp4"],
  size: 1000,
  mtime: 1_700_000_000_000,
};

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "smbx-thumbs-"));
});
afterEach(async () => {
  vi.restoreAllMocks();
  await rm(dir, { recursive: true, force: true });
});

/** Every file in the cache folder, as paths relative to it. */
async function stored(): Promise<string[]> {
  const files: string[] = [];
  for (const group of await readdir(dir)) {
    for (const name of await readdir(path.join(dir, group))) files.push(`${group}/${name}`);
  }
  return files.sort();
}

const MB = 1024 * 1024;
const picture = (bytes: number, fill = 1) => Buffer.alloc(bytes, fill);

describe("cacheKey", () => {
  it("is the same for the same file", () => {
    expect(cacheKey(identity)).toBe(cacheKey({ ...identity, segments: [...identity.segments] }));
    expect(cacheKey(identity)).toMatch(/^[0-9a-f]{64}$/);
  });

  it("treats a server name the same however it is capitalised", () => {
    expect(cacheKey({ ...identity, host: "NAS.Local" })).toBe(cacheKey(identity));
  });

  it("changes when anything about the file does", () => {
    const keys = [
      identity,
      { ...identity, host: "other.local" },
      { ...identity, port: 4450 },
      { ...identity, segments: ["Media", "Videos", "Clip.mp4"] },
      { ...identity, size: 1001 },
      { ...identity, mtime: identity.mtime + 1 },
    ].map(cacheKey);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("cannot be confused by names that contain the separator", () => {
    expect(cacheKey({ ...identity, segments: ["a", "b/c"] })).not.toBe(cacheKey({ ...identity, segments: ["a/b", "c"] }));
  });
});

describe("thumbnail cache", () => {
  it("knows nothing about a file it has not seen", async () => {
    const cache = createThumbCache({ dir, maxBytes: 10 * MB });
    expect(await cache.get(cacheKey(identity))).toBeNull();
  });

  it("returns what was stored", async () => {
    const cache = createThumbCache({ dir, maxBytes: 10 * MB });
    const key = cacheKey(identity);
    await cache.put(key, picture(5000, 7));
    const found = await cache.get(key);
    expect(Buffer.isBuffer(found) && found.equals(picture(5000, 7))).toBe(true);
  });

  it("survives a restart", async () => {
    const key = cacheKey(identity);
    await createThumbCache({ dir, maxBytes: 10 * MB }).put(key, picture(5000));
    expect(await createThumbCache({ dir, maxBytes: 10 * MB }).get(key)).not.toBeNull();
  });

  it("keeps its files readable by the app's own account only", async () => {
    const cache = createThumbCache({ dir, maxBytes: 10 * MB });
    const key = cacheKey(identity);
    await cache.put(key, picture(5000));
    const [file] = await stored();
    expect((await stat(path.join(dir, file))).mode & 0o777).toBe(0o600);
    expect((await stat(path.join(dir, path.dirname(file)))).mode & 0o777).toBe(0o700);
    expect(file).toBe(`${key.slice(0, 2)}/${key}.jpg`);
  });

  it("leaves no half-written files behind", async () => {
    const cache = createThumbCache({ dir, maxBytes: 10 * MB });
    await Promise.all(
      Array.from({ length: 20 }, (_, i) => cache.put(cacheKey({ ...identity, size: i }), picture(3000))),
    );
    const files = await stored();
    expect(files).toHaveLength(20);
    expect(files.every((file) => file.endsWith(".jpg"))).toBe(true);
  });

  it("remembers that a file has no preview, for a day", async () => {
    let clock = 1_000_000;
    const cache = createThumbCache({ dir, maxBytes: 10 * MB, now: () => clock });
    const key = cacheKey(identity);
    await cache.put(key, null);
    expect(await cache.get(key)).toBe("none");
    clock += 23 * 60 * 60 * 1000;
    expect(await cache.get(key)).toBe("none");
    clock += 2 * 60 * 60 * 1000;
    expect(await cache.get(key)).toBeNull();
  });

  it("prefers a preview over an older note that there was none", async () => {
    const cache = createThumbCache({ dir, maxBytes: 10 * MB });
    const key = cacheKey(identity);
    await cache.put(key, null);
    await cache.put(key, picture(5000));
    expect(Buffer.isBuffer(await cache.get(key))).toBe(true);
  });

  it("removes the least recently used previews when it is full", async () => {
    let clock = 1_000_000_000_000;
    const cache = createThumbCache({ dir, maxBytes: 1 * MB, now: () => (clock += 1000) });
    const keys = Array.from({ length: 12 }, (_, i) => cacheKey({ ...identity, size: i }));

    // Nine previews of 100 KB fit; using the first one again makes it the newest.
    for (const key of keys.slice(0, 9)) await cache.put(key, picture(100 * 1024));
    await cache.get(keys[0]);
    // Give the "used" time a moment to reach the disk before more is added.
    await new Promise((resolve) => setTimeout(resolve, 50));
    for (const key of keys.slice(9)) await cache.put(key, picture(100 * 1024));

    const kept = await Promise.all(keys.map(async (key) => (await cache.get(key)) !== null));
    expect(kept[0], "the one that was used again").toBe(true);
    expect(kept[11], "the newest").toBe(true);
    expect(kept[1], "the oldest unused").toBe(false);
    const bytes = (await stored()).length * 100 * 1024;
    expect(bytes).toBeLessThanOrEqual(1 * MB);
  });

  it("clears out the remains of a write that was cut short", async () => {
    const clock = Date.now() + 10 * 60 * 1000;
    const cache = createThumbCache({ dir, maxBytes: 300 * 1024, now: () => clock });
    await cache.put(cacheKey(identity), picture(100 * 1024));
    const [existing] = await stored();
    await writeFile(path.join(dir, path.dirname(existing), "left-over.abc.tmp"), picture(1000));
    // Filling it up makes it tidy.
    for (let i = 1; i < 5; i++) await cache.put(cacheKey({ ...identity, size: i }), picture(100 * 1024));
    expect((await stored()).some((file) => file.endsWith(".tmp"))).toBe(false);
  });

  it("keeps nothing when its size is set to zero", async () => {
    const cache = createThumbCache({ dir, maxBytes: 0 });
    const key = cacheKey(identity);
    await cache.put(key, picture(5000));
    expect(await cache.get(key)).toBeNull();
    expect(await readdir(dir)).toEqual([]);
  });

  it("does not fail a request when the folder cannot be written", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    // A file where the folder should be.
    const blocked = path.join(dir, "not-a-folder");
    await writeFile(blocked, "x");
    const cache = createThumbCache({ dir: blocked, maxBytes: 10 * MB });
    const key = cacheKey(identity);
    await expect(cache.put(key, picture(5000))).resolves.toBeUndefined();
    expect(await cache.get(key)).toBeNull();
    expect(log).toHaveBeenCalled();
  });
});
