import { describe, expect, it } from "vitest";
import { fileHref } from "@/lib/paths";
import { ORIGINAL_AS_PREVIEW_LIMIT, previewSources } from "@/lib/preview";

const folder = ["Media", "Photos"];
const file = (name: string, size: number, mtime = 1_700_000_000_000) => ({ name, dir: false, size, mtime });

describe("previewSources", () => {
  it("tries a JPEG's embedded preview first, then the photo itself when it is small", () => {
    const sources = previewSources(folder, file("a b.jpg", 400_000));
    expect(sources).toHaveLength(2);
    expect(sources[0]).toMatch(/^\/api\/thumb\/Media\/Photos\/a%20b\.jpg\?v=/);
    expect(sources[1]).toBe(fileHref([...folder, "a b.jpg"]));
  });

  it("never loads a big photo whole just for the list", () => {
    const sources = previewSources(folder, file("big.JPEG", ORIGINAL_AS_PREVIEW_LIMIT + 1));
    expect(sources).toHaveLength(1);
    expect(sources[0]).toMatch(/^\/api\/thumb\//);
  });

  it("uses small images of other kinds directly", () => {
    expect(previewSources(folder, file("icon.png", 20_000))).toEqual([fileHref([...folder, "icon.png"])]);
    expect(previewSources(folder, file("huge.png", 9_000_000))).toEqual([]);
  });

  it("has nothing for folders and other files", () => {
    expect(previewSources(folder, { name: "photos.jpg", dir: true, size: 0, mtime: 0 })).toEqual([]);
    expect(previewSources(folder, file("clip.mp4", 1000))).toEqual([]);
    expect(previewSources(folder, file("notes.txt", 10))).toEqual([]);
  });

  it("asks again when the file changes", () => {
    const [before] = previewSources(folder, file("a.jpg", 5_000_000, 1000));
    const [resaved] = previewSources(folder, file("a.jpg", 5_000_000, 2000));
    const [resized] = previewSources(folder, file("a.jpg", 5_000_001, 1000));
    expect(new Set([before, resaved, resized]).size).toBe(3);
  });
});
