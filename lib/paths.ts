/** A location on the server: the share name followed by the folders inside it. */
export type Segments = readonly string[];

/**
 * A name is safe to hand to the SMB server when it cannot change which
 * directory the path points at.
 */
export function isSafeSegment(segment: string): boolean {
  return (
    segment.length > 0 &&
    segment !== "." &&
    segment !== ".." &&
    !/[\\/\0]/.test(segment)
  );
}

export function encodeSegments(segments: Segments): string {
  return segments.map(encodeURIComponent).join("/");
}

export function browseHref(segments: Segments): string {
  return segments.length === 0 ? "/browse" : `/browse/${encodeSegments(segments)}`;
}

export function fileHref(segments: Segments, download = false): string {
  return `/api/file/${encodeSegments(segments)}${download ? "?download=1" : ""}`;
}

/**
 * The small preview stored inside a photo. `version` changes when the file
 * does, so the browser can keep the answer for as long as it likes.
 */
export function thumbHref(segments: Segments, version: string): string {
  return `/api/thumb/${encodeSegments(segments)}?v=${encodeURIComponent(version)}`;
}

export function searchHref(segments: Segments, query: string): string {
  const params = new URLSearchParams({ q: query, path: encodeSegments(segments) });
  return `/api/search?${params}`;
}

/** A folder page opened straight onto one of its photos or videos. */
export function viewHref(folder: Segments, name: string): string {
  return `${browseHref(folder)}?view=${encodeURIComponent(name)}`;
}

/**
 * Decodes the percent-encoded segments of a URL path. Returns `null` when a
 * segment is malformed or would escape its directory.
 */
export function decodeSegments(encoded: readonly string[]): string[] | null {
  const out: string[] = [];
  for (const part of encoded) {
    let decoded: string;
    try {
      decoded = decodeURIComponent(part);
    } catch {
      return null;
    }
    if (!isSafeSegment(decoded)) return null;
    out.push(decoded);
  }
  return out;
}

export type ShareAddress = {
  host: string;
  port: number;
  /** Share name and folders, when the address points inside the server. */
  path: string[];
};

/**
 * Accepts the ways people write a share: `nas.local`, `nas.local/Media`,
 * `smb://nas.local:4450/Media/Photos`, `\\nas\Media`.
 */
/** Why `parseShareAddress` turned an address down, as a sentence for the person who typed it. */
export function describeAddressProblem(input: string): string {
  const authority = input
    .trim()
    .replace(/\\/g, "/")
    .replace(/^(smb|cifs):/i, "")
    .replace(/^\/+/, "")
    .split("/")[0];
  if (authority.includes("@")) {
    return "Leave the username out of the address and type it in the Username field.";
  }
  const port = /:(\d+)$/.exec(authority);
  if (port && !authority.startsWith("[") && (Number(port[1]) < 1 || Number(port[1]) > 65535)) {
    return `${port[1]} is not a valid port. Ports go from 1 to 65535; leave the port off to use the standard one.`;
  }
  if (/\s/.test(authority)) {
    return "A server name cannot contain spaces. Enter its network name or IP address, like nas.local/Media.";
  }
  return "Enter the server as a name or address, optionally followed by a share, like nas.local/Media.";
}

export function parseShareAddress(input: string): ShareAddress | null {
  let rest = input.trim().replace(/\\/g, "/");
  rest = rest.replace(/^(smb|cifs):/i, "").replace(/^\/+/, "");
  if (!rest) return null;

  const [authority, ...pathParts] = rest.split("/");
  let host = authority;
  let port = 445;

  const bracketed = /^\[([^\]]+)\](?::(\d+))?$/.exec(authority);
  if (bracketed) {
    host = bracketed[1];
    if (bracketed[2]) port = Number(bracketed[2]);
  } else {
    const withPort = /^([^:]+):(\d+)$/.exec(authority);
    if (withPort) {
      host = withPort[1];
      port = Number(withPort[2]);
    }
  }

  if (!host || /[\s@]/.test(host)) return null;
  if (!Number.isInteger(port) || port < 1 || port > 65535) return null;

  const path: string[] = [];
  for (const part of pathParts) {
    if (!part) continue;
    let decoded = part;
    try {
      decoded = decodeURIComponent(part);
    } catch {
      // Not percent-encoded; keep the text as typed.
    }
    if (!isSafeSegment(decoded)) return null;
    path.push(decoded);
  }
  return { host, port, path };
}
