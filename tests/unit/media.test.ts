import { describe, expect, it } from "vitest";
import { extensionOf, mediaKind, mediaType } from "@/lib/media";

describe("extensionOf", () => {
  it("returns the lower-case extension", () => {
    expect(extensionOf("IMG_0001.JPG")).toBe("jpg");
    expect(extensionOf("archive.tar.gz")).toBe("gz");
  });

  it("returns nothing for names without one", () => {
    expect(extensionOf("README")).toBe("");
    expect(extensionOf(".hidden")).toBe("");
  });
});

describe("mediaKind", () => {
  it.each([
    ["photo.jpeg", "image"],
    ["photo.HEIC", "image"],
    ["clip.mp4", "video"],
    ["clip.mkv", "video"],
    ["song.mp3", "audio"],
    ["song.flac", "audio"],
    ["notes.txt", "other"],
    ["page.html", "other"],
    ["mp4", "other"],
  ] as const)("%s is %s", (name, kind) => {
    expect(mediaKind(name)).toBe(kind);
  });
});

describe("mediaType", () => {
  it("names the type of media files", () => {
    expect(mediaType("a.jpg")).toBe("image/jpeg");
    expect(mediaType("a.svg")).toBe("image/svg+xml");
    expect(mediaType("a.mkv")).toBe("video/x-matroska");
    expect(mediaType("a.mp3")).toBe("audio/mpeg");
  });

  it("has no type for anything a browser could run", () => {
    expect(mediaType("page.html")).toBeUndefined();
    expect(mediaType("script.js")).toBeUndefined();
    expect(mediaType("noext")).toBeUndefined();
  });
});
