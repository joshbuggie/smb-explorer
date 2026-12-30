import { describe, expect, it } from "vitest";
import { fileHref } from "@/lib/paths";
import { isJpeg, ORIGINAL_AS_PREVIEW_LIMIT, previewKind, previewSources } from "@/lib/preview";

const folder = ["Media", "Photos"];
const file = (name: string, size: number, mtime = 1_700_000_000_000) => ({ name, dir: false, size, mtime });

describe("previewKind", () => {
  it.each([
    ["a.jpg", "image"],
    ["a.HEIC", "image"],
    ["a.png", "image"],
    ["a.mp4", "video"],
    ["a.mkv", "video"],
    ["a.svg", null],
    ["a.ico", null],
    ["a.mp3", null],
    ["a.txt", null],
    ["mp4", null],
  ] as const)("%s: %s", (name, kind) => {
    expect(previewKind(name)).toBe(kind);
  });
});

describe("isJpeg", () => {
  it("knows JPEGs by any of their extensions", () => {
    expect(["a.jpg", "a.JPEG", "a.jfif"].every(isJpeg)).toBe(true);
    expect(["a.png", "a.jpg.txt", "jpg"].some(isJpeg)).toBe(false);
  });
});

describe("previewSources", () => {
  it("asks the server for a photo's preview first, then uses the photo itself when it is small", () => {
    const sources = previewSources(folder, file("a b.jpg", 400_000));
    expect(sources).toHaveLength(2);
    expect(sources[0]).toMatch(/^\/api\/thumb\/Media\/Photos\/a%20b\.jpg\?v=/);
    expect(sources[1]).toBe(fileHref([...folder, "a b.jpg"]));
  });

  it("never loads a big photo whole just for the list", () => {
    for (const name of ["big.JPEG", "huge.png"]) {
      const sources = previewSources(folder, file(name, ORIGINAL_AS_PREVIEW_LIMIT + 1));
      expect(sources).toHaveLength(1);
      expect(sources[0]).toMatch(/^\/api\/thumb\//);
    }
  });

  it("asks the server for a frame of a video, and never loads the video for the list", () => {
    const sources = previewSources(["Media", "Videos"], file("clip 1.mp4", 1000));
    expect(sources).toHaveLength(1);
    expect(sources[0]).toMatch(/^\/api\/thumb\/Media\/Videos\/clip%201\.mp4\?v=/);
  });

  it("shows a small drawing as it is, without asking the server to draw it", () => {
    expect(previewSources(folder, file("logo.svg", 2000))).toEqual([fileHref([...folder, "logo.svg"])]);
    expect(previewSources(folder, file("map.svg", 5_000_000))).toEqual([]);
  });

  it("has nothing for folders and other files", () => {
    expect(previewSources(folder, { name: "photos.jpg", dir: true, size: 0, mtime: 0 })).toEqual([]);
    expect(previewSources(folder, file("song.mp3", 1000))).toEqual([]);
    expect(previewSources(folder, file("notes.txt", 10))).toEqual([]);
  });

  it("asks again when the file changes", () => {
    const [before] = previewSources(folder, file("a.jpg", 5_000_000, 1000));
    const [resaved] = previewSources(folder, file("a.jpg", 5_000_000, 2000));
    const [resized] = previewSources(folder, file("a.jpg", 5_000_001, 1000));
    expect(new Set([before, resaved, resized]).size).toBe(3);
  });
});
