import { extensionOf, mediaKind } from "./media";
import { fileHref, thumbHref, type Segments } from "./paths";
import type { Entry } from "./smb";

/**
 * A photo this small is cheap enough to load whole and let the browser scale
 * down in the list, when it carries no preview of its own.
 */
export const ORIGINAL_AS_PREVIEW_LIMIT = 1024 * 1024;

const HAS_EXIF = new Set(["jpg", "jpeg", "jfif"]);

/**
 * Where to look for a small picture of a file, best first. Empty for
 * anything that is not an image, and for big images without a preview.
 */
export function previewSources(folder: Segments, entry: Entry): string[] {
  if (entry.dir || mediaKind(entry.name) !== "image") return [];
  const path = [...folder, entry.name];
  const sources: string[] = [];
  if (HAS_EXIF.has(extensionOf(entry.name))) {
    sources.push(thumbHref(path, `${entry.size.toString(36)}-${entry.mtime.toString(36)}`));
  }
  if (entry.size <= ORIGINAL_AS_PREVIEW_LIMIT) sources.push(fileHref(path));
  return sources;
}
