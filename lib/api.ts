import type { NextApiRequest } from "next";
import { decodeSegments } from "./paths";
import { COOKIE_NAME, unseal, type Credentials } from "./session-cookie";
import { SmbFailure } from "./smb";

/** Helpers shared by the Pages Router endpoints under `pages/api`. */

export function sessionOf(req: NextApiRequest): Credentials | null {
  const cookie = req.cookies[COOKIE_NAME];
  return cookie ? unseal(cookie) : null;
}

/**
 * The share path that follows `prefix` in a request URL, decoded exactly once
 * from its raw form. `null` when the URL is malformed or names nothing.
 */
export function segmentsAfter(url: string, prefix: string): string[] | null {
  const pathname = url.split("?", 1)[0];
  if (!pathname.startsWith(prefix)) return null;
  return decodeSegments(pathname.slice(prefix.length).split("/").filter(Boolean));
}

export function failureStatus(err: unknown): { status: number; message: string } {
  if (err instanceof SmbFailure) {
    const status =
      err.kind === "not-found" || err.kind === "is-a-folder" || err.kind === "not-a-folder"
        ? 404
        : err.kind === "denied"
          ? 403
          : err.kind === "auth"
            ? 401
            : 502;
    return { status, message: err.message };
  }
  console.error("Request failed", err);
  return { status: 500, message: "The file could not be read." };
}

/** Lets at most `limit` tasks run at once; the rest wait their turn. */
export function limiter(limit: number): <T>(task: () => Promise<T>) => Promise<T> {
  let running = 0;
  const waiting: (() => void)[] = [];
  return async (task) => {
    if (running >= limit) await new Promise<void>((resolve) => waiting.push(resolve));
    else running++;
    try {
      return await task();
    } finally {
      // A finished task hands its place straight to the next in line, so a
      // newcomer cannot slip in between and push the count over the limit.
      const next = waiting.shift();
      if (next) next();
      else running--;
    }
  };
}
