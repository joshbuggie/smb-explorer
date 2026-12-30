import { extensionOf, mediaKind } from "./media";
import { fileHref, thumbHref, type Segments } from "./paths";
import type { Entry } from "./smb";

/**
 * A photo this small is cheap enough to load whole and let the browser scale
 * down in the list, when the server has no preview of it.
 */
export const ORIGINAL_AS_PREVIEW_LIMIT = 1024 * 1024;

/** Images the server does not try to draw: SVGs are programs as much as pictures. */
const NOT_DRAWN = new Set(["svg", "ico"]);

/** JPEGs, which may carry a ready-made preview from the camera. */
export function isJpeg(name: string): boolean {
  return ["jpg", "jpeg", "jfif"].includes(extensionOf(name));
}

/** What kind of preview the server can have for a file, if any. */
export function previewKind(name: string): "image" | "video" | null {
  const kind = mediaKind(name);
  if (kind === "video") return "video";
  if (kind === "image" && !NOT_DRAWN.has(extensionOf(name))) return "image";
  return null;
}

/**
 * Where to look for a small picture of a file, best first: the server's
 * preview, then for a small image the image itself. Empty for anything that
 * is neither a photo nor a video.
 */
export function previewSources(folder: Segments, entry: Entry): string[] {
  if (entry.dir) return [];
  const path = [...folder, entry.name];
  const sources: string[] = [];
  if (previewKind(entry.name)) {
    sources.push(thumbHref(path, `${entry.size.toString(36)}-${entry.mtime.toString(36)}`));
  }
  if (mediaKind(entry.name) === "image" && entry.size <= ORIGINAL_AS_PREVIEW_LIMIT) {
    sources.push(fileHref(path));
  }
  return sources;
}
