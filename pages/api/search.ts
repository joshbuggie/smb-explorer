import type { NextApiRequest, NextApiResponse } from "next";
import { sessionOf } from "@/lib/api";
import { decodeSegments } from "@/lib/paths";
import { MAX_QUERY_LENGTH, MIN_QUERY_LENGTH, searchTree, type FolderLister } from "@/lib/search";
import { listDirectoryWithLinks, listShares, SmbFailure } from "@/lib/smb";

// Searches the folders below `path` for names containing `q` and streams what
// it finds, one JSON object per line, so results show up while the search is
// still running. Closing the connection stops the search.

export const config = { api: { responseLimit: false } };

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    res.status(405).end();
    return;
  }

  const session = sessionOf(req);
  if (!session) {
    res.status(401).send("Not connected.");
    return;
  }

  const query = typeof req.query.q === "string" ? req.query.q.trim() : "";
  if (query.length < MIN_QUERY_LENGTH || query.length > MAX_QUERY_LENGTH) {
    res.status(400).send(`Search for ${MIN_QUERY_LENGTH} to ${MAX_QUERY_LENGTH} characters.`);
    return;
  }

  // Next.js has already percent-decoded the query string once, which leaves
  // the individually encoded folder names joined by slashes.
  const path = typeof req.query.path === "string" ? req.query.path : "";
  const start = decodeSegments(path.split("/").filter(Boolean));
  if (!start) {
    res.status(404).send("Not found.");
    return;
  }

  const list: FolderLister = async (segments) =>
    segments.length === 0
      ? (await listShares(session)).map((entry) => ({ entry, link: false }))
      : listDirectoryWithLinks(session, segments);

  const stop = new AbortController();
  res.on("close", () => stop.abort());

  res.writeHead(200, {
    "Content-Type": "application/x-ndjson; charset=utf-8",
    // no-transform also keeps Next.js from buffering the lines to compress them.
    "Cache-Control": "private, no-store, no-transform",
    "X-Content-Type-Options": "nosniff",
  });

  try {
    const events = searchTree(list, start, query, {
      signal: stop.signal,
      // Losing the server ends the search; one unreadable folder does not.
      isFatal: (err) => err instanceof SmbFailure && (err.kind === "unreachable" || err.kind === "auth"),
    });
    for await (const event of events) {
      if (stop.signal.aborted) break;
      res.write(`${JSON.stringify(event)}\n`);
    }
  } catch (err) {
    console.error("Search failed", err);
  }
  res.end();
}
