/**
 * Cameras and phones store a small ready-made preview inside most JPEGs, in
 * the EXIF block at the start of the file. This module finds that preview so
 * it can be shown in the file list. Nothing is decoded or re-encoded: the
 * bytes returned are the ones the camera wrote.
 */

/** How much of a file to read to be sure of seeing its whole EXIF block. */
export const EXIF_HEAD_BYTES = 128 * 1024;

export type EmbeddedThumbnail = {
  /** A complete JPEG, exactly as stored inside the file. */
  data: Buffer;
  /** EXIF orientation of the main image, 1 to 8; 1 means upright. */
  orientation: number;
};

const TAG_ORIENTATION = 0x0112;
const TAG_THUMBNAIL_OFFSET = 0x0201;
const TAG_THUMBNAIL_LENGTH = 0x0202;
const TYPE_SHORT = 3;

type Directory = { tags: Map<number, number>; next: number };

type ExifBlock = {
  /** Offset of the TIFF header, which every offset inside the block counts from. */
  tiff: number;
  main: Directory;
  follow: (from: Directory) => Directory | null;
  /** Whether `length` bytes at `at` lie within what was read. */
  inside: (at: number, length: number) => boolean;
};

/**
 * Opens the EXIF block: its main directory, and a way to read the one that
 * follows. `null` when the bytes are not a JPEG with a readable EXIF block.
 */
function readExif(head: Buffer): ExifBlock | null {
  const tiff = findExif(head);
  if (tiff === null) return null;

  const order = head.toString("latin1", tiff, tiff + 2);
  if (order !== "II" && order !== "MM") return null;
  const little = order === "II";
  const u16 = (at: number) => (little ? head.readUInt16LE(at) : head.readUInt16BE(at));
  const u32 = (at: number) => (little ? head.readUInt32LE(at) : head.readUInt32BE(at));
  const inside = (at: number, length: number) => at >= tiff && at + length <= head.length;

  if (!inside(tiff, 8) || u16(tiff + 2) !== 42) return null;

  /** Reads one directory: its numeric tags, and where the next directory starts. */
  const readDirectory = (at: number): Directory | null => {
    if (!inside(at, 2)) return null;
    const count = u16(at);
    if (!inside(at + 2, count * 12 + 4)) return null;
    const tags = new Map<number, number>();
    for (let i = 0; i < count; i++) {
      const entry = at + 2 + i * 12;
      const type = u16(entry + 2);
      tags.set(u16(entry), type === TYPE_SHORT ? u16(entry + 8) : u32(entry + 8));
    }
    return { tags, next: u32(at + 2 + count * 12) };
  };

  const main = readDirectory(tiff + u32(tiff + 4));
  if (!main) return null;
  return {
    tiff,
    main,
    follow: (from) => (from.next === 0 ? null : readDirectory(tiff + from.next)),
    inside,
  };
}

function orientationOf(main: Directory): number {
  const orientation = main.tags.get(TAG_ORIENTATION) ?? 1;
  return orientation >= 1 && orientation <= 8 ? orientation : 1;
}

/** EXIF orientation of a JPEG, 1 to 8, read from its first bytes; 1 (upright) when it records none. */
export function exifOrientation(head: Buffer): number {
  const exif = readExif(head);
  return exif ? orientationOf(exif.main) : 1;
}

/** Finds the EXIF preview in the first bytes of a JPEG, or `null` when it has none. */
export function embeddedThumbnail(head: Buffer): EmbeddedThumbnail | null {
  const exif = readExif(head);
  if (!exif) return null;
  const { tiff, main, inside } = exif;
  const preview = exif.follow(main);
  if (!preview) return null;

  const offset = preview.tags.get(TAG_THUMBNAIL_OFFSET);
  const length = preview.tags.get(TAG_THUMBNAIL_LENGTH);
  if (offset === undefined || length === undefined || length < 64) return null;
  const start = tiff + offset;
  if (!inside(start, length)) return null;
  // The preview has to be a JPEG itself; some cameras store raw pixels instead.
  if (head[start] !== 0xff || head[start + 1] !== 0xd8) return null;

  return { data: head.subarray(start, start + length), orientation: orientationOf(main) };
}

/** Offset of the TIFF header inside the JPEG's EXIF segment, or `null`. */
function findExif(head: Buffer): number | null {
  if (head.length < 4 || head[0] !== 0xff || head[1] !== 0xd8) return null;
  let at = 2;
  while (at + 4 <= head.length) {
    if (head[at] !== 0xff) return null;
    const marker = head[at + 1];
    if (marker === 0xff) {
      at++; // padding between segments
      continue;
    }
    // Start of the picture data, or the end of the file: no EXIF after this.
    if (marker === 0xda || marker === 0xd9) return null;
    const length = head.readUInt16BE(at + 2);
    if (length < 2) return null;
    if (
      marker === 0xe1 &&
      length >= 8 &&
      at + 10 <= head.length &&
      head.toString("latin1", at + 4, at + 10) === "Exif\0\0"
    ) {
      return at + 10;
    }
    at += 2 + length;
  }
  return null;
}

/**
 * The preview is stored the way the sensor saw it; the orientation is only
 * recorded for the main image. This puts a minimal EXIF header, holding just
 * that orientation, in front of the untouched preview so a browser turns it
 * the same way as the full photo.
 */
export function withOrientation(thumbnail: Buffer, orientation: number): Buffer {
  if (orientation === 1) return thumbnail;
  const header = Buffer.from([
    0xff, 0xd8, // start of image
    0xff, 0xe1, 0x00, 0x22, // EXIF segment, 34 bytes including this length
    0x45, 0x78, 0x69, 0x66, 0x00, 0x00, // "Exif\0\0"
    0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00, // little-endian TIFF, directory at 8
    0x01, 0x00, // one entry
    0x12, 0x01, 0x03, 0x00, 0x01, 0x00, 0x00, 0x00, orientation, 0x00, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x00, // no further directory
  ]);
  return Buffer.concat([header, thumbnail.subarray(2)]);
}
