import { describe, expect, it } from "vitest";
import { embeddedThumbnail, exifOrientation, withOrientation } from "@/lib/exif";

/** A stand-in for the small JPEG a camera embeds: the right markers around filler. */
function preview(length = 200): Buffer {
  const data = Buffer.alloc(length, 0x55);
  data[0] = 0xff;
  data[1] = 0xd8;
  data[length - 2] = 0xff;
  data[length - 1] = 0xd9;
  return data;
}

type Options = {
  order?: "II" | "MM";
  orientation?: number;
  /** The embedded preview; `null` leaves the preview directory out. */
  thumbnail?: Buffer | null;
  /** Other segments that come before the EXIF one. */
  before?: Buffer;
};

/** Builds the start of a camera JPEG: an EXIF block, then the picture data. */
function cameraJpeg({ order = "II", orientation, thumbnail = preview(), before = Buffer.alloc(0) }: Options = {}): Buffer {
  const little = order === "II";
  const u16 = (value: number) => {
    const out = Buffer.alloc(2);
    if (little) out.writeUInt16LE(value);
    else out.writeUInt16BE(value);
    return out;
  };
  const u32 = (value: number) => {
    const out = Buffer.alloc(4);
    if (little) out.writeUInt32LE(value);
    else out.writeUInt32BE(value);
    return out;
  };
  const entry = (tag: number, type: 3 | 4, value: number) =>
    Buffer.concat([u16(tag), u16(type), u32(1), type === 3 ? Buffer.concat([u16(value), u16(0)]) : u32(value)]);

  const mainEntries = orientation === undefined ? [] : [entry(0x0112, 3, orientation)];
  const mainLength = 2 + mainEntries.length * 12 + 4;
  const previewOffset = 8 + mainLength;
  const previewLength = 2 + 2 * 12 + 4;
  const dataOffset = previewOffset + previewLength;

  const tiff = Buffer.concat([
    Buffer.from(order, "latin1"),
    u16(42),
    u32(8),
    u16(mainEntries.length),
    ...mainEntries,
    u32(thumbnail ? previewOffset : 0),
    ...(thumbnail
      ? [u16(2), entry(0x0201, 4, dataOffset), entry(0x0202, 4, thumbnail.length), u32(0), thumbnail]
      : []),
  ]);

  const exif = Buffer.concat([Buffer.from("Exif\0\0", "latin1"), tiff]);
  const length = Buffer.alloc(2);
  length.writeUInt16BE(exif.length + 2);
  return Buffer.concat([
    Buffer.from([0xff, 0xd8]),
    before,
    Buffer.from([0xff, 0xe1]),
    length,
    exif,
    Buffer.from([0xff, 0xda, 0x00, 0x08, 1, 2, 3, 4, 5, 6]), // the picture itself starts here
  ]);
}

describe("embeddedThumbnail", () => {
  it("finds the preview and the orientation in a little-endian file", () => {
    const thumbnail = preview();
    const found = embeddedThumbnail(cameraJpeg({ thumbnail, orientation: 6 }));
    expect(found?.orientation).toBe(6);
    expect(found?.data.equals(thumbnail)).toBe(true);
  });

  it("reads big-endian files too", () => {
    const thumbnail = preview(321);
    const found = embeddedThumbnail(cameraJpeg({ order: "MM", thumbnail, orientation: 8 }));
    expect(found?.orientation).toBe(8);
    expect(found?.data.equals(thumbnail)).toBe(true);
  });

  it("treats a photo without an orientation as upright", () => {
    expect(embeddedThumbnail(cameraJpeg())?.orientation).toBe(1);
  });

  it("ignores an orientation that means nothing", () => {
    expect(embeddedThumbnail(cameraJpeg({ orientation: 9 }))?.orientation).toBe(1);
    expect(embeddedThumbnail(cameraJpeg({ orientation: 0 }))?.orientation).toBe(1);
  });

  it("skips segments that come before the EXIF block", () => {
    const jfif = Buffer.from([0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]);
    expect(embeddedThumbnail(cameraJpeg({ before: jfif }))).not.toBeNull();
  });

  it("returns the stored bytes themselves, not a copy that could differ", () => {
    const file = cameraJpeg();
    const found = embeddedThumbnail(file)!;
    expect(file.includes(found.data)).toBe(true);
  });

  it("finds nothing in a photo that has no preview", () => {
    expect(embeddedThumbnail(cameraJpeg({ thumbnail: null, orientation: 6 }))).toBeNull();
  });

  it("finds nothing in a JPEG without EXIF, or in something that is not a JPEG", () => {
    expect(embeddedThumbnail(Buffer.from([0xff, 0xd8, 0xff, 0xda, 0x00, 0x08, 1, 2, 3, 4, 5, 6]))).toBeNull();
    expect(embeddedThumbnail(Buffer.from("\x89PNG\r\n\x1a\n and so on", "latin1"))).toBeNull();
    expect(embeddedThumbnail(Buffer.alloc(0))).toBeNull();
  });

  it("refuses a preview that is not itself a JPEG", () => {
    expect(embeddedThumbnail(cameraJpeg({ thumbnail: Buffer.alloc(200, 0x55) }))).toBeNull();
  });

  it("refuses a preview too small to be a picture", () => {
    expect(embeddedThumbnail(cameraJpeg({ thumbnail: preview(40) }))).toBeNull();
  });

  it("refuses a preview that is cut off by the end of what was read", () => {
    const whole = cameraJpeg({ thumbnail: preview(5000) });
    expect(embeddedThumbnail(whole.subarray(0, 2000))).toBeNull();
  });

  it("never throws on damaged files", () => {
    const good = cameraJpeg({ orientation: 3 });
    // Cut the file short at every length.
    for (let length = 0; length <= good.length; length++) {
      expect(() => embeddedThumbnail(good.subarray(0, length))).not.toThrow();
    }
    // Overwrite each byte in turn with values that upset lengths and offsets.
    for (let at = 0; at < good.length; at++) {
      for (const value of [0x00, 0xff]) {
        const damaged = Buffer.from(good);
        damaged[at] = value;
        expect(() => embeddedThumbnail(damaged)).not.toThrow();
      }
    }
  });
});

describe("exifOrientation", () => {
  it("reads the orientation of a photo, with or without a preview", () => {
    expect(exifOrientation(cameraJpeg({ orientation: 6 }))).toBe(6);
    expect(exifOrientation(cameraJpeg({ orientation: 8, thumbnail: null }))).toBe(8);
    expect(exifOrientation(cameraJpeg({ order: "MM", orientation: 3, thumbnail: null }))).toBe(3);
  });

  it("calls a photo upright when it says nothing, or nothing sensible", () => {
    expect(exifOrientation(cameraJpeg({ thumbnail: null }))).toBe(1);
    expect(exifOrientation(cameraJpeg({ orientation: 42, thumbnail: null }))).toBe(1);
    expect(exifOrientation(Buffer.from([0xff, 0xd8, 0xff, 0xda, 0x00, 0x08, 1, 2, 3, 4, 5, 6]))).toBe(1);
    expect(exifOrientation(Buffer.alloc(0))).toBe(1);
  });

  it("reads the header that withOrientation writes", () => {
    for (const orientation of [2, 3, 4, 5, 6, 7, 8]) {
      expect(exifOrientation(withOrientation(preview(), orientation))).toBe(orientation);
    }
  });

  it("never throws on damaged files", () => {
    const good = cameraJpeg({ orientation: 6, thumbnail: null });
    for (let length = 0; length <= good.length; length++) {
      expect(() => exifOrientation(good.subarray(0, length))).not.toThrow();
    }
    for (let at = 0; at < good.length; at++) {
      const damaged = Buffer.from(good);
      damaged[at] = 0xff;
      expect(() => exifOrientation(damaged)).not.toThrow();
    }
  });
});

describe("withOrientation", () => {
  it("leaves an upright preview alone", () => {
    const thumbnail = preview();
    expect(withOrientation(thumbnail, 1)).toBe(thumbnail);
  });

  it("puts a small EXIF header in front and keeps every preview byte", () => {
    const thumbnail = preview();
    const turned = withOrientation(thumbnail, 6);
    expect(turned.length).toBe(thumbnail.length + 36);
    expect(turned.subarray(0, 38).toString("hex")).toBe(
      "ffd8" + "ffe10022" + "457869660000" + "49492a0008000000" + "0100" + "120103000100000006000000" + "00000000",
    );
    expect(turned.subarray(38).equals(thumbnail.subarray(2))).toBe(true);
  });
});
