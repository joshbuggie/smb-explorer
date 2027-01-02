"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  ArrowDownNarrowWide,
  ArrowUpNarrowWide,
  AudioLines,
  ChevronRight,
  Download,
  File,
  Film,
  Folder,
  FolderOpen,
  FolderSearch,
  Image as ImageIcon,
  LayoutGrid,
  List,
  LoaderCircle,
  Music,
  Play,
  Search,
  X,
} from "lucide-react";
import { formatBytes, formatDate, plural } from "@/lib/format";
import { mediaKind, type MediaKind } from "@/lib/media";
import { browseHref, fileHref, searchHref, viewHref } from "@/lib/paths";
import { useHydrated, usePref } from "@/lib/prefs";
import { MIN_QUERY_LENGTH, SEARCH_LIMITS, type SearchEvent, type SearchHit } from "@/lib/search";
import type { Entry } from "@/lib/smb";
import { INTO_FOLDER } from "@/lib/transitions";
import { LinkIcon } from "./link-icon";
import { usePlayer } from "./player";
import { Thumb } from "./thumb";
import { Viewer } from "./viewer";

type SortBy = "name" | "date" | "size";
type Sort = { by: SortBy; descending: boolean };

const SORT_KEY = "smbx.sort";
const DEFAULT_SORT = "name:asc";
const LAYOUT_KEY = "smbx.layout";

function parseSort(raw: string): Sort {
  const [by, direction] = raw.split(":");
  return {
    by: by === "date" || by === "size" ? by : "name",
    descending: direction === "desc",
  };
}

function formatSort(sort: Sort): string {
  return `${sort.by}:${sort.descending ? "desc" : "asc"}`;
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

type Kind = MediaKind | "folder";

const KIND_STYLE: Record<Kind, { icon: typeof File; className: string }> = {
  folder: { icon: Folder, className: "bg-kind-folder/12 text-kind-folder" },
  image: { icon: ImageIcon, className: "bg-kind-image/12 text-kind-image" },
  video: { icon: Film, className: "bg-kind-video/12 text-kind-video" },
  audio: { icon: Music, className: "bg-kind-audio/12 text-kind-audio" },
  other: { icon: File, className: "bg-raised text-muted" },
};

const kindOf = (entry: Entry): Kind => (entry.dir ? "folder" : mediaKind(entry.name));

const focusRing = "focus-visible:outline-2 focus-visible:outline-accent";

const rowClass =
  "grid w-full min-h-14 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 rounded-lg px-2 py-2 text-left " +
  `transition-colors hover:bg-raised focus-visible:bg-raised ${focusRing} ` +
  "sm:grid-cols-[auto_minmax(0,1fr)_5.5rem_7.5rem_1.25rem]";

const tileClass = `block w-full rounded-lg p-1 text-left transition-colors hover:bg-raised focus-visible:bg-raised ${focusRing}`;

type Handlers = {
  /** Opens a photo or video of this folder in the viewer. */
  onOpen: (name: string) => void;
  onPlay: (folder: string[], entry: Entry) => void;
};

/**
 * The right kind of link for an entry: folders navigate, photos and videos
 * open the viewer, music goes to the player, anything else downloads.
 * `local` entries are in the folder on screen; others were found by a search.
 */
function EntryLink({
  folder,
  entry,
  local,
  className,
  onOpen,
  onPlay,
  children,
}: Handlers & {
  folder: string[];
  entry: Entry;
  local: boolean;
  className: string;
  children: React.ReactNode;
}) {
  const path = [...folder, entry.name];
  const kind = kindOf(entry);
  if (kind === "folder") {
    return (
      <Link href={browseHref(path)} transitionTypes={INTO_FOLDER} className={className}>
        {children}
      </Link>
    );
  }
  if (kind === "other") {
    return (
      <a href={fileHref(path, true)} download={entry.name} title={`Download ${entry.name}`} className={className}>
        {children}
      </a>
    );
  }
  if (kind === "audio") {
    return (
      <button type="button" onClick={() => onPlay(folder, entry)} className={className}>
        {children}
      </button>
    );
  }
  if (!local) {
    return (
      <Link href={viewHref(folder, entry.name)} className={className}>
        {children}
      </Link>
    );
  }
  return (
    <a
      href={`?view=${encodeURIComponent(entry.name)}`}
      className={className}
      onClick={(e) => {
        // Let the browser handle open-in-new-tab and friends.
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
        e.preventDefault();
        onOpen(entry.name);
      }}
    >
      {children}
    </a>
  );
}

function FolderTrailing() {
  return (
    <LinkIcon className="size-4">
      <ChevronRight className="size-4" aria-hidden />
    </LinkIcon>
  );
}

function Trailing({ kind, playing }: { kind: Kind; playing: boolean }) {
  if (kind === "folder") return <FolderTrailing />;
  if (kind === "other") return <Download className="size-4" aria-hidden />;
  if (playing) return <AudioLines className="size-4 text-accent" aria-label="Playing" />;
  return null;
}

function RowBody({
  folder,
  entry,
  hydrated,
  playing,
  where,
}: {
  folder: string[];
  entry: Entry;
  hydrated: boolean;
  playing: boolean;
  /** For search results: the folder the entry was found in. */
  where?: string;
}) {
  const kind = kindOf(entry);
  const { icon: Icon, className } = KIND_STYLE[kind];
  const size = entry.dir ? "" : formatBytes(entry.size);
  const date = formatDate(entry.mtime, hydrated);
  return (
    <>
      <Thumb
        folder={folder}
        entry={entry}
        className={`size-9 rounded-lg ${className}`}
        badge={kind === "video" ? <VideoBadge small /> : null}
      >
        <Icon className="size-4.5" aria-hidden />
      </Thumb>
      <span className="min-w-0">
        <span className={`block truncate text-[15px] font-medium ${playing ? "text-accent" : ""}`}>
          {entry.name}
        </span>
        {where !== undefined ? (
          <span className="block truncate text-xs text-muted">in {where}</span>
        ) : size || date ? (
          <span className="block truncate text-xs text-muted sm:hidden">
            {[size, date].filter(Boolean).join(" · ")}
          </span>
        ) : null}
      </span>
      <span className="hidden text-right text-sm text-muted tabular-nums sm:block">{size}</span>
      <span className="hidden text-right text-sm text-muted tabular-nums sm:block">{date}</span>
      <span className="flex w-5 justify-end text-muted/70">
        <Trailing kind={kind} playing={playing} />
      </span>
    </>
  );
}

/** Marks a picture in the list as a frame of a video, not a photo. */
function VideoBadge({ small = false }: { small?: boolean }) {
  return (
    <span
      aria-hidden
      className={`absolute flex items-center justify-center rounded-full bg-black/60 text-white ${
        small ? "inset-0 m-auto size-4" : "right-1.5 bottom-1.5 size-6"
      }`}
    >
      <Play className={small ? "size-2.5 translate-x-px" : "size-3.5 translate-x-px"} fill="currentColor" />
    </span>
  );
}

function TileBody({ folder, entry, playing }: { folder: string[]; entry: Entry; playing: boolean }) {
  const kind = kindOf(entry);
  const { icon: Icon, className } = KIND_STYLE[kind];
  return (
    <>
      <Thumb
        folder={folder}
        entry={entry}
        className={`aspect-square w-full rounded-md ${className}`}
        badge={kind === "video" ? <VideoBadge /> : null}
      >
        <Icon className="size-7" aria-hidden />
      </Thumb>
      <span className={`mt-1 block truncate px-0.5 text-xs ${playing ? "font-medium text-accent" : ""}`}>
        {entry.name}
      </span>
    </>
  );
}

type SearchState = {
  query: string;
  status: "running" | "done" | "failed";
  hits: SearchHit[];
  folders: number;
  skipped: number;
  stopped: Extract<SearchEvent, { type: "done" }>["stopped"] | "cancelled";
};

function searchSummary(search: SearchState): string {
  if (search.status === "running") {
    return `Searching… ${plural(search.folders, "folder")} so far`;
  }
  if (search.status === "failed") return "The search was interrupted.";
  const parts = [`${plural(search.hits.length, "match", "matches")} in ${plural(search.folders, "folder")}`];
  if (search.stopped === "folders") {
    parts.push(`stopped after ${SEARCH_LIMITS.folders.toLocaleString("en-US")} folders`);
  } else if (search.stopped === "hits") parts.push("showing the first matches only");
  else if (search.stopped === "time") parts.push("stopped after a minute");
  else if (search.stopped === "failed") parts.push("the server stopped answering");
  else if (search.stopped === "cancelled") parts.push("stopped early");
  if (search.skipped) parts.push(`${plural(search.skipped, "folder")} could not be opened`);
  return parts.join(" · ");
}

export function FileBrowser({ segments, entries }: { segments: string[]; entries: Entry[] }) {
  const hydrated = useHydrated();
  const [sortPref, setSortPref] = usePref(SORT_KEY, DEFAULT_SORT);
  const sort = parseSort(sortPref);
  const [layout, setLayout] = usePref(LAYOUT_KEY, "list");
  const grid = layout === "grid";
  const [filter, setFilter] = useState("");
  const player = usePlayer();

  const sorted = useMemo(
    () => sortEntries(entries, sort),
    // `sort` is rebuilt on every render; its two fields are what matter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [entries, sort.by, sort.descending],
  );
  const needle = filter.trim();
  const visible = useMemo(() => {
    const lower = needle.toLowerCase();
    return lower ? sorted.filter((e) => e.name.toLowerCase().includes(lower)) : sorted;
  }, [sorted, needle]);

  // What the viewer steps through, and what the player queues up.
  const viewable = useMemo(
    () => sorted.filter((e) => !e.dir && ["image", "video"].includes(mediaKind(e.name))),
    [sorted],
  );
  const tracks = useMemo(
    () => sorted.filter((e) => !e.dir && mediaKind(e.name) === "audio"),
    [sorted],
  );

  // The open file lives in the URL, so the browser's back button closes the
  // viewer and a link to a photo or video can be shared.
  const viewName = useSearchParams()?.get("view") ?? null;
  const viewIndex = viewName === null ? -1 : viewable.findIndex((e) => e.name === viewName);
  const openedHere = useRef(false);

  // A viewer that was just closed stays for a moment, to fade out.
  const [lastViewIndex, setLastViewIndex] = useState(viewIndex);
  const [leaving, setLeaving] = useState(-1);
  if (lastViewIndex !== viewIndex) {
    setLastViewIndex(viewIndex);
    setLeaving(viewIndex < 0 ? lastViewIndex : -1);
  }
  const shownIndex = viewIndex >= 0 ? viewIndex : leaving;
  const closed = useCallback(() => setLeaving(-1), []);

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
      const next = viewable[viewIndex + delta];
      if (next) {
        window.history.replaceState(null, "", `?view=${encodeURIComponent(next.name)}`);
      }
    },
    [viewable, viewIndex],
  );

  const here = segments.join("/");
  const play = useCallback(
    (folder: string[], entry: Entry) => {
      // A track in this folder brings the rest of the folder along as its
      // queue; one found by a search plays alone.
      const index = folder.join("/") === here ? tracks.findIndex((t) => t.name === entry.name) : -1;
      if (index >= 0) {
        player.play(
          tracks.map((track) => ({ folder: segments, entry: track })),
          index,
        );
      } else {
        player.play([{ folder, entry }], 0);
      }
    },
    [here, player, segments, tracks],
  );
  const isPlaying = (folder: string[], entry: Entry) =>
    player.current !== null &&
    player.current.entry.name === entry.name &&
    player.current.folder.join("/") === folder.join("/");

  // Searching the folders below this one.
  const [search, setSearch] = useState<SearchState | null>(null);
  const running = useRef<AbortController | null>(null);

  const stopSearch = useCallback(() => {
    running.current?.abort();
    running.current = null;
  }, []);
  useEffect(() => stopSearch, [stopSearch]);

  const runSearch = useCallback(
    async (query: string) => {
      stopSearch();
      const controller = new AbortController();
      running.current = controller;
      setSearch({ query, status: "running", hits: [], folders: 0, skipped: 0, stopped: null });
      const update = (change: (current: SearchState) => SearchState) =>
        setSearch((current) => (current && current.query === query ? change(current) : current));

      let finished = false;
      try {
        const response = await fetch(searchHref(segments, query), { signal: controller.signal });
        if (!response.ok || !response.body) throw new Error(`Search answered ${response.status}`);
        const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
        let pending = "";
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          const lines = (pending + value).split("\n");
          pending = lines.pop() ?? "";
          const events = lines.filter(Boolean).map((line) => JSON.parse(line) as SearchEvent);
          if (events.length === 0) continue;
          update((current) => {
            const next = { ...current, hits: [...current.hits] };
            for (const event of events) {
              if (event.type === "hit") {
                next.hits.push({ folder: event.folder, entry: event.entry });
              } else if (event.type === "progress") {
                next.folders = event.folders;
              } else {
                finished = true;
                next.status = "done";
                next.folders = event.folders;
                next.skipped = event.skipped;
                next.stopped = event.stopped;
              }
            }
            return next;
          });
        }
      } catch {
        // Falls through: a search that did not finish is marked below.
      }
      if (controller.signal.aborted) return;
      if (!finished) update((current) => ({ ...current, status: "failed" }));
    },
    [segments, stopSearch],
  );

  const cancelSearch = useCallback(() => {
    stopSearch();
    setSearch((current) =>
      current && current.status === "running"
        ? { ...current, status: "done", stopped: "cancelled" }
        : current,
    );
  }, [stopSearch]);

  const changeFilter = (value: string) => {
    setFilter(value);
    if (search) {
      stopSearch();
      setSearch(null);
    }
  };

  const folderCount = entries.filter((e) => e.dir).length;
  const fileCount = entries.length - folderCount;
  const atRoot = segments.length === 0;
  const canSearch = needle.length >= MIN_QUERY_LENGTH && folderCount > 0;
  const SortIcon = sort.descending ? ArrowDownNarrowWide : ArrowUpNarrowWide;
  const LayoutIcon = grid ? List : LayoutGrid;
  const handlers: Handlers = { onOpen: open, onPlay: play };
  const controlClass =
    "flex w-10 items-center justify-center text-muted hover:bg-raised hover:text-text";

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
            onChange={(e) => changeFilter(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && canSearch && search?.query !== needle) void runSearch(needle);
            }}
            placeholder="Filter by name"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="search"
            className="h-10 w-full rounded-lg border border-line bg-surface pr-9 pl-9 text-base outline-none placeholder:text-muted/70 focus:border-accent focus:ring-2 focus:ring-accent/25 sm:text-sm [&::-webkit-search-cancel-button]:hidden"
          />
          {filter ? (
            <button
              type="button"
              onClick={() => changeFilter("")}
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
                onChange={(e) => setSortPref(formatSort({ ...sort, by: e.target.value as SortBy }))}
                className="h-full cursor-pointer appearance-none rounded-l-lg bg-transparent pr-2 pl-3 text-base outline-none focus-visible:ring-2 focus-visible:ring-accent/40 sm:text-sm"
              >
                <option value="name">Name</option>
                <option value="date">Modified</option>
                <option value="size">Size</option>
              </select>
            </label>
            <button
              type="button"
              onClick={() => setSortPref(formatSort({ ...sort, descending: !sort.descending }))}
              aria-label={sort.descending ? "Sorted descending. Switch to ascending" : "Sorted ascending. Switch to descending"}
              className={`${controlClass} rounded-r-lg border-l border-line`}
            >
              <SortIcon className="size-4" aria-hidden />
            </button>
          </div>
        ) : null}

        <button
          type="button"
          onClick={() => setLayout(grid ? "list" : "grid")}
          aria-label={grid ? "Showing a grid. Switch to a list" : "Showing a list. Switch to a grid"}
          className={`${controlClass} h-10 shrink-0 rounded-lg border border-line bg-surface`}
        >
          <LayoutIcon className="size-4" aria-hidden />
        </button>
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
          {needle ? ` · ${visible.length.toLocaleString("en-US")} shown` : ""}
        </p>
      ) : null}

      {visible.length === 0 ? (
        <p className={`text-center text-sm text-muted ${canSearch ? "py-8" : "py-16"}`}>
          {entries.length === 0
            ? atRoot
              ? "This server does not list any shares for this account."
              : "This folder is empty."
            : `Nothing in this folder matches “${needle}”.`}
        </p>
      ) : grid ? (
        <ul className="grid grid-cols-3 gap-1 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6">
          {visible.map((entry) => (
            <li key={entry.name} className="min-w-0">
              <EntryLink folder={segments} entry={entry} local className={tileClass} {...handlers}>
                <TileBody folder={segments} entry={entry} playing={isPlaying(segments, entry)} />
              </EntryLink>
            </li>
          ))}
        </ul>
      ) : (
        <ul>
          {visible.map((entry) => (
            <li key={entry.name} className="file-row">
              <EntryLink folder={segments} entry={entry} local className={rowClass} {...handlers}>
                <RowBody
                  folder={segments}
                  entry={entry}
                  hydrated={hydrated}
                  playing={isPlaying(segments, entry)}
                />
              </EntryLink>
            </li>
          ))}
        </ul>
      )}

      {canSearch && search?.query !== needle ? (
        <button
          type="button"
          onClick={() => void runSearch(needle)}
          className={`mt-3 flex w-full items-center justify-center gap-2 rounded-lg border border-line px-3 py-2.5 text-sm font-medium transition-colors hover:bg-raised ${focusRing}`}
        >
          <FolderSearch className="size-4 shrink-0 text-muted" aria-hidden />
          <span className="truncate">Search subfolders for “{needle}”</span>
        </button>
      ) : null}

      {search ? (
        <section aria-label="Matches in subfolders" className="mt-5">
          <div className="flex min-h-9 items-center gap-3 border-t border-line px-2 pt-3">
            <div className="min-w-0 flex-1">
              <h2 className="text-sm font-semibold">In subfolders</h2>
              <p className="truncate text-xs text-muted" role="status">
                {searchSummary(search)}
              </p>
            </div>
            {search.status === "running" ? (
              <>
                <LoaderCircle className="size-4 shrink-0 animate-spin text-muted" aria-hidden />
                <button
                  type="button"
                  onClick={cancelSearch}
                  className="shrink-0 rounded-lg border border-line px-3 py-1.5 text-sm font-medium hover:bg-raised"
                >
                  Stop
                </button>
              </>
            ) : null}
          </div>
          {search.hits.length === 0 && search.status !== "running" ? (
            <p className="py-8 text-center text-sm text-muted">
              Nothing in the subfolders matches “{search.query}”.
            </p>
          ) : (
            <ul className="mt-1">
              {search.hits.map(({ folder, entry }) => {
                const where = folder.slice(segments.length).join(" / ");
                return (
                  <li key={`${folder.join("/")}/${entry.name}`} className="file-row flex items-center gap-1">
                    <EntryLink
                      folder={folder}
                      entry={entry}
                      local={false}
                      className={`${rowClass} min-w-0 flex-1`}
                      {...handlers}
                    >
                      <RowBody
                        folder={folder}
                        entry={entry}
                        hydrated={hydrated}
                        playing={isPlaying(folder, entry)}
                        where={where}
                      />
                    </EntryLink>
                    <Link
                      href={browseHref(folder)}
                      transitionTypes={INTO_FOLDER}
                      aria-label={`Open the folder ${where}`}
                      title={`Open the folder ${where}`}
                      className={`flex size-10 shrink-0 items-center justify-center rounded-lg text-muted transition-colors hover:bg-raised hover:text-text ${focusRing}`}
                    >
                      <LinkIcon className="size-4">
                        <FolderOpen className="size-4" aria-hidden />
                      </LinkIcon>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      ) : null}

      {shownIndex >= 0 && shownIndex < viewable.length ? (
        <Viewer
          segments={segments}
          items={viewable}
          index={shownIndex}
          closing={viewIndex < 0}
          onClose={close}
          onStep={step}
          onClosed={closed}
        />
      ) : null}
    </>
  );
}
