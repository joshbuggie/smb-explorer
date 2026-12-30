"use client";

import { useCallback, useMemo, useRef, useState, useSyncExternalStore } from "react";
import Link, { useLinkStatus } from "next/link";
import { useSearchParams } from "next/navigation";
import {
  ArrowDownNarrowWide,
  ArrowUpNarrowWide,
  ChevronRight,
  Download,
  File,
  Film,
  Folder,
  Image as ImageIcon,
  LoaderCircle,
  Music,
  Search,
  X,
} from "lucide-react";
import { formatBytes, formatDate, plural } from "@/lib/format";
import { mediaKind, type MediaKind } from "@/lib/media";
import { browseHref, fileHref } from "@/lib/paths";
import type { Entry } from "@/lib/smb";
import { Viewer } from "./viewer";

type SortBy = "name" | "date" | "size";
type Sort = { by: SortBy; descending: boolean };

const SORT_KEY = "smbx.sort";
const DEFAULT_SORT = "name:asc";
const sortListeners = new Set<() => void>();

function subscribeToSort(listener: () => void) {
  sortListeners.add(listener);
  return () => {
    sortListeners.delete(listener);
  };
}

function readSort(): string {
  try {
    return window.localStorage.getItem(SORT_KEY) ?? DEFAULT_SORT;
  } catch {
    return DEFAULT_SORT;
  }
}

function writeSort(sort: Sort) {
  try {
    window.localStorage.setItem(SORT_KEY, `${sort.by}:${sort.descending ? "desc" : "asc"}`);
  } catch {
    // Storage is unavailable (private mode); the choice lasts until reload.
  }
  for (const listener of sortListeners) listener();
}

function parseSort(raw: string): Sort {
  const [by, direction] = raw.split(":");
  return {
    by: by === "date" || by === "size" ? by : "name",
    descending: direction === "desc",
  };
}

const noSubscription = () => () => {};

/** False during server rendering and hydration, true afterwards. */
function useHydrated(): boolean {
  return useSyncExternalStore(
    noSubscription,
    () => true,
    () => false,
  );
}

// A fixed locale keeps the order identical on the server and in the browser.
const byName = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

function sortEntries(entries: Entry[], sort: Sort): Entry[] {
  const direction = sort.descending ? -1 : 1;
  return [...entries].sort((a, b) => {
    if (a.dir !== b.dir) return a.dir ? -1 : 1;
    let order = 0;
    if (sort.by === "date") order = a.mtime - b.mtime;
    else if (sort.by === "size" && !a.dir) order = a.size - b.size;
    return (order || byName.compare(a.name, b.name)) * direction;
  });
}

const KIND_STYLE: Record<MediaKind | "folder", { icon: typeof File; className: string }> = {
  folder: { icon: Folder, className: "bg-kind-folder/12 text-kind-folder" },
  image: { icon: ImageIcon, className: "bg-kind-image/12 text-kind-image" },
  video: { icon: Film, className: "bg-kind-video/12 text-kind-video" },
  audio: { icon: Music, className: "bg-kind-audio/12 text-kind-audio" },
  other: { icon: File, className: "bg-raised text-muted" },
};

const rowClass =
  "grid w-full min-h-14 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 rounded-lg px-2 py-2 text-left " +
  "transition-colors hover:bg-raised focus-visible:bg-raised focus-visible:outline-2 focus-visible:outline-accent " +
  "sm:grid-cols-[auto_minmax(0,1fr)_5.5rem_7.5rem_1.25rem]";

function RowBody({
  entry,
  kind,
  hydrated,
  trailing,
}: {
  entry: Entry;
  kind: MediaKind | "folder";
  hydrated: boolean;
  trailing: React.ReactNode;
}) {
  const { icon: Icon, className } = KIND_STYLE[kind];
  const size = entry.dir ? "" : formatBytes(entry.size);
  const date = formatDate(entry.mtime, hydrated);
  return (
    <>
      <span className={`flex size-9 items-center justify-center rounded-lg ${className}`}>
        <Icon className="size-4.5" aria-hidden />
      </span>
      <span className="min-w-0">
        <span className="block truncate text-[15px] font-medium">{entry.name}</span>
        {size || date ? (
          <span className="block truncate text-xs text-muted sm:hidden">
            {[size, date].filter(Boolean).join(" · ")}
          </span>
        ) : null}
      </span>
      <span className="hidden text-right text-sm text-muted tabular-nums sm:block">{size}</span>
      <span className="hidden text-right text-sm text-muted tabular-nums sm:block">{date}</span>
      <span className="flex w-5 justify-end text-muted/70">{trailing}</span>
    </>
  );
}

function FolderTrailing() {
  const { pending } = useLinkStatus();
  return pending ? (
    <LoaderCircle className="size-4 animate-spin" aria-label="Opening" />
  ) : (
    <ChevronRight className="size-4" aria-hidden />
  );
}

export function FileBrowser({ segments, entries }: { segments: string[]; entries: Entry[] }) {
  const hydrated = useHydrated();
  const sort = parseSort(useSyncExternalStore(subscribeToSort, readSort, () => DEFAULT_SORT));
  const [filter, setFilter] = useState("");

  const sorted = useMemo(
    () => sortEntries(entries, sort),
    // `sort` is rebuilt on every render; its two fields are what matter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [entries, sort.by, sort.descending],
  );
  const visible = useMemo(() => {
    const needle = filter.trim().toLowerCase();
    return needle ? sorted.filter((e) => e.name.toLowerCase().includes(needle)) : sorted;
  }, [sorted, filter]);
  const media = useMemo(
    () => sorted.filter((e) => !e.dir && mediaKind(e.name) !== "other"),
    [sorted],
  );

  // The open file lives in the URL, so the browser's back button closes the
  // viewer and a link to a photo or video can be shared.
  const viewName = useSearchParams()?.get("view") ?? null;
  const viewIndex = viewName === null ? -1 : media.findIndex((e) => e.name === viewName);
  const openedHere = useRef(false);

  const open = useCallback((name: string) => {
    openedHere.current = true;
    window.history.pushState(null, "", `?view=${encodeURIComponent(name)}`);
  }, []);

  const close = useCallback(() => {
    if (openedHere.current) {
      openedHere.current = false;
      window.history.back();
    } else {
      window.history.replaceState(null, "", window.location.pathname);
    }
  }, []);

  const step = useCallback(
    (delta: number) => {
      const next = media[viewIndex + delta];
      if (next) {
        window.history.replaceState(null, "", `?view=${encodeURIComponent(next.name)}`);
      }
    },
    [media, viewIndex],
  );

  const folderCount = entries.filter((e) => e.dir).length;
  const fileCount = entries.length - folderCount;
  const atRoot = segments.length === 0;
  const SortIcon = sort.descending ? ArrowDownNarrowWide : ArrowUpNarrowWide;

  return (
    <>
      <div className="flex items-center gap-2 py-3">
        <label className="relative min-w-0 flex-1">
          <span className="sr-only">Filter this folder by name</span>
          <Search
            className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted"
            aria-hidden
          />
          <input
            type="search"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Filter by name"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            className="h-10 w-full rounded-lg border border-line bg-surface pr-9 pl-9 text-base outline-none placeholder:text-muted/70 focus:border-accent focus:ring-2 focus:ring-accent/25 sm:text-sm [&::-webkit-search-cancel-button]:hidden"
          />
          {filter ? (
            <button
              type="button"
              onClick={() => setFilter("")}
              aria-label="Clear filter"
              className="absolute top-1/2 right-1.5 flex size-7 -translate-y-1/2 items-center justify-center rounded-md text-muted hover:bg-raised hover:text-text"
            >
              <X className="size-4" aria-hidden />
            </button>
          ) : null}
        </label>

        {!atRoot ? (
          <div className="flex h-10 shrink-0 items-stretch rounded-lg border border-line bg-surface">
            <label className="flex items-center">
              <span className="sr-only">Sort by</span>
              <select
                value={sort.by}
                onChange={(e) => writeSort({ ...sort, by: e.target.value as SortBy })}
                className="h-full cursor-pointer appearance-none rounded-l-lg bg-transparent pr-2 pl-3 text-base outline-none focus-visible:ring-2 focus-visible:ring-accent/40 sm:text-sm"
              >
                <option value="name">Name</option>
                <option value="date">Modified</option>
                <option value="size">Size</option>
              </select>
            </label>
            <button
              type="button"
              onClick={() => writeSort({ ...sort, descending: !sort.descending })}
              aria-label={sort.descending ? "Sorted descending. Switch to ascending" : "Sorted ascending. Switch to descending"}
              className="flex w-10 items-center justify-center rounded-r-lg border-l border-line text-muted hover:bg-raised hover:text-text"
            >
              <SortIcon className="size-4" aria-hidden />
            </button>
          </div>
        ) : null}
      </div>

      {entries.length > 0 ? (
        <p className="px-2 pb-1 text-xs text-muted">
          {atRoot
            ? plural(entries.length, "share")
            : [
                folderCount ? plural(folderCount, "folder") : "",
                fileCount ? plural(fileCount, "file") : "",
              ]
                .filter(Boolean)
                .join(" · ")}
          {filter.trim() ? ` · ${visible.length.toLocaleString("en-US")} shown` : ""}
        </p>
      ) : null}

      {visible.length === 0 ? (
        <p className="py-16 text-center text-sm text-muted">
          {entries.length === 0
            ? atRoot
              ? "This server does not list any shares for this account."
              : "This folder is empty."
            : `Nothing here matches “${filter.trim()}”.`}
        </p>
      ) : (
        <ul>
          {visible.map((entry) => {
            const path = [...segments, entry.name];
            if (entry.dir) {
              return (
                <li key={entry.name} className="file-row">
                  <Link href={browseHref(path)} className={rowClass}>
                    <RowBody
                      entry={entry}
                      kind="folder"
                      hydrated={hydrated}
                      trailing={<FolderTrailing />}
                    />
                  </Link>
                </li>
              );
            }
            const kind = mediaKind(entry.name);
            if (kind === "other") {
              return (
                <li key={entry.name} className="file-row">
                  <a
                    href={fileHref(path, true)}
                    download={entry.name}
                    className={rowClass}
                    title={`Download ${entry.name}`}
                  >
                    <RowBody
                      entry={entry}
                      kind={kind}
                      hydrated={hydrated}
                      trailing={<Download className="size-4" aria-hidden />}
                    />
                  </a>
                </li>
              );
            }
            return (
              <li key={entry.name} className="file-row">
                <a
                  href={`?view=${encodeURIComponent(entry.name)}`}
                  className={rowClass}
                  onClick={(e) => {
                    // Let the browser handle open-in-new-tab and friends.
                    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                    e.preventDefault();
                    open(entry.name);
                  }}
                >
                  <RowBody entry={entry} kind={kind} hydrated={hydrated} trailing={null} />
                </a>
              </li>
            );
          })}
        </ul>
      )}

      {viewIndex >= 0 ? (
        <Viewer
          segments={segments}
          items={media}
          index={viewIndex}
          onClose={close}
          onStep={step}
        />
      ) : null}
    </>
  );
}
