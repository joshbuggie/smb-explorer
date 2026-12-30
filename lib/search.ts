import type { Entry } from "./smb";

/**
 * Finds files and folders by name below a starting folder. SMB has no search
 * of its own, so this lists folders one after another, nearest first, and
 * reports matches as it goes.
 */

export type SearchHit = {
  /** The folder the match is in, as share name followed by folders. */
  folder: string[];
  entry: Entry;
};

export type SearchEvent =
  | ({ type: "hit" } & SearchHit)
  | { type: "progress"; folders: number }
  | {
      type: "done";
      folders: number;
      hits: number;
      /** Folders that could not be opened, usually for lack of permission. */
      skipped: number;
      /** Why the search ended before every folder was read, if it did. */
      stopped: null | "folders" | "hits" | "time" | "failed";
    };

export type SearchLimits = { folders: number; hits: number; ms: number; depth: number };

export const SEARCH_LIMITS: SearchLimits = {
  folders: 5000,
  hits: 300,
  ms: 60_000,
  depth: 16,
};

export const MIN_QUERY_LENGTH = 2;
export const MAX_QUERY_LENGTH = 100;

export type ListedEntry = { entry: Entry; link: boolean };

/** Lists one folder. An empty path lists the server's shares. */
export type FolderLister = (segments: string[]) => Promise<ListedEntry[]>;

/** Whether an error means the whole search should stop, not just this folder. */
export type IsFatal = (err: unknown) => boolean;

export async function* searchTree(
  list: FolderLister,
  start: string[],
  query: string,
  options: {
    signal?: AbortSignal;
    limits?: SearchLimits;
    isFatal?: IsFatal;
    now?: () => number;
  } = {},
): AsyncGenerator<SearchEvent> {
  const { signal, limits = SEARCH_LIMITS, isFatal = () => false, now = Date.now } = options;
  const needle = query.trim().toLowerCase();
  const deadline = now() + limits.ms;
  const queue: { segments: string[]; depth: number }[] = [{ segments: start, depth: 0 }];

  let folders = 0;
  let hits = 0;
  let skipped = 0;
  let stopped: Extract<SearchEvent, { type: "done" }>["stopped"] = null;

  walk: for (let next = 0; next < queue.length; next++) {
    if (signal?.aborted) return;
    if (folders >= limits.folders) {
      stopped = "folders";
      break;
    }
    if (now() > deadline) {
      stopped = "time";
      break;
    }

    const { segments, depth } = queue[next];
    let listed: ListedEntry[];
    try {
      listed = await list(segments);
    } catch (err) {
      if (isFatal(err)) {
        stopped = "failed";
        break;
      }
      // A folder this account may not open, or one removed meanwhile.
      skipped++;
      continue;
    }
    folders++;

    for (const { entry, link } of listed) {
      // The starting folder's own contents are already on screen.
      if (depth > 0 && entry.name.toLowerCase().includes(needle)) {
        hits++;
        yield { type: "hit", folder: segments, entry };
        if (hits >= limits.hits) {
          stopped = "hits";
          break walk;
        }
      }
      // Links are not followed: they can point back up the tree.
      if (entry.dir && !link && depth < limits.depth) {
        queue.push({ segments: [...segments, entry.name], depth: depth + 1 });
      }
    }
    yield { type: "progress", folders };
  }

  if (signal?.aborted) return;
  yield { type: "done", folders, hits, skipped, stopped };
}
