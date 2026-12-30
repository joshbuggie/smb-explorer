import { describe, expect, it } from "vitest";
import { searchTree, type ListedEntry, type SearchEvent, type SearchLimits } from "@/lib/search";

const folder = (name: string, link = false): ListedEntry => ({
  entry: { name, dir: true, size: 0, mtime: 0 },
  link,
});
const file = (name: string): ListedEntry => ({ entry: { name, dir: false, size: 1, mtime: 0 }, link: false });

/** A pretend share. Folders that are not listed here cannot be opened. */
const TREE: Record<string, ListedEntry[]> = {
  Media: [folder("Photos"), folder("Videos"), folder("Locked"), file("wedding plan.txt")],
  "Media/Photos": [folder("2019"), file("cat.jpg"), file("Wedding cake.jpg")],
  "Media/Photos/2019": [folder("Wedding"), file("beach.jpg")],
  "Media/Photos/2019/Wedding": [file("first dance.mp4"), file("WEDDING speech.mp3")],
  "Media/Videos": [file("wedding.mp4"), folder("Back to Media", true)],
};

function fakeShare(tree = TREE) {
  const listed: string[] = [];
  const list = async (segments: string[]) => {
    const key = segments.join("/");
    listed.push(key);
    const entries = tree[key];
    if (!entries) throw new Error(`cannot open ${key}`);
    return entries;
  };
  return { list, listed };
}

async function collect(events: AsyncGenerator<SearchEvent>): Promise<SearchEvent[]> {
  const out: SearchEvent[] = [];
  for await (const event of events) out.push(event);
  return out;
}

const hitsOf = (events: SearchEvent[]) =>
  events.flatMap((event) => (event.type === "hit" ? [`${event.folder.join("/")}/${event.entry.name}`] : []));
const doneOf = (events: SearchEvent[]) => events.find((event) => event.type === "done");
const limits = (override: Partial<SearchLimits>): SearchLimits => ({
  folders: 1000,
  hits: 1000,
  ms: 60_000,
  depth: 16,
  ...override,
});

describe("searchTree", () => {
  it("finds names in every folder below the start, nearest first, whatever their case", async () => {
    const { list } = fakeShare();
    const events = await collect(searchTree(list, ["Media"], "wedding"));
    expect(hitsOf(events)).toEqual([
      "Media/Photos/Wedding cake.jpg",
      "Media/Videos/wedding.mp4",
      "Media/Photos/2019/Wedding",
      "Media/Photos/2019/Wedding/WEDDING speech.mp3",
    ]);
  });

  it("leaves out the starting folder's own contents, which are already on screen", async () => {
    const { list } = fakeShare();
    const events = await collect(searchTree(list, ["Media"], "wedding plan"));
    expect(hitsOf(events)).toEqual([]);
  });

  it("ends with a summary", async () => {
    const { list } = fakeShare();
    const events = await collect(searchTree(list, ["Media"], " Wedding "));
    expect(events.at(-1)).toEqual({ type: "done", folders: 5, hits: 4, skipped: 1, stopped: null });
  });

  it("reports progress after each folder", async () => {
    const { list } = fakeShare();
    const events = await collect(searchTree(list, ["Media"], "nothing matches this"));
    const progress = events.flatMap((event) => (event.type === "progress" ? [event.folders] : []));
    expect(progress).toEqual([1, 2, 3, 4, 5]);
  });

  it("counts a folder it may not open and carries on", async () => {
    const { list, listed } = fakeShare();
    const events = await collect(searchTree(list, ["Media"], "wedding"));
    expect(listed).toContain("Media/Locked");
    expect(doneOf(events)).toMatchObject({ skipped: 1, stopped: null });
  });

  it("does not follow links, which can lead back up the tree", async () => {
    const { list, listed } = fakeShare();
    await collect(searchTree(list, ["Media"], "wedding"));
    expect(listed).not.toContain("Media/Videos/Back to Media");
  });

  it("stops when the server is lost", async () => {
    const { list, listed } = fakeShare();
    const events = await collect(searchTree(list, ["Media"], "wedding", { isFatal: () => true }));
    expect(doneOf(events)).toMatchObject({ stopped: "failed" });
    // Photos and Videos were read; Locked failed, and nothing after it was tried.
    expect(listed).toEqual(["Media", "Media/Photos", "Media/Videos", "Media/Locked"]);
  });

  it("stops at the limit on matches", async () => {
    const { list } = fakeShare();
    const events = await collect(searchTree(list, ["Media"], "wedding", { limits: limits({ hits: 2 }) }));
    expect(hitsOf(events)).toHaveLength(2);
    expect(events.at(-1)).toMatchObject({ type: "done", hits: 2, stopped: "hits" });
  });

  it("stops at the limit on folders", async () => {
    const { list, listed } = fakeShare();
    const events = await collect(searchTree(list, ["Media"], "wedding", { limits: limits({ folders: 2 }) }));
    expect(listed).toEqual(["Media", "Media/Photos"]);
    expect(doneOf(events)).toMatchObject({ folders: 2, stopped: "folders" });
  });

  it("stops when it has taken too long", async () => {
    const { list } = fakeShare();
    let clock = 0;
    const events = await collect(
      searchTree(list, ["Media"], "wedding", { limits: limits({ ms: 25 }), now: () => (clock += 10) }),
    );
    expect(doneOf(events)).toMatchObject({ stopped: "time" });
    expect(doneOf(events)!.folders).toBeLessThan(5);
  });

  it("goes no deeper than the depth limit", async () => {
    const { list, listed } = fakeShare();
    const events = await collect(searchTree(list, ["Media"], "wedding", { limits: limits({ depth: 1 }) }));
    expect(listed).toEqual(["Media", "Media/Photos", "Media/Videos", "Media/Locked"]);
    expect(hitsOf(events)).toEqual(["Media/Photos/Wedding cake.jpg", "Media/Videos/wedding.mp4"]);
  });

  it("stops reading folders once it is cancelled, and sends no summary", async () => {
    const { list, listed } = fakeShare();
    const cancel = new AbortController();
    const events: SearchEvent[] = [];
    for await (const event of searchTree(list, ["Media"], "wedding", { signal: cancel.signal })) {
      events.push(event);
      if (event.type === "progress") cancel.abort();
    }
    expect(listed).toEqual(["Media"]);
    expect(doneOf(events)).toBeUndefined();
  });

  it("can start from the list of shares", async () => {
    const { list } = fakeShare({ "": [folder("Media")], ...TREE });
    const events = await collect(searchTree(list, [], "wedding"));
    // One level down from the share list, the share's own files count too.
    expect(hitsOf(events)).toContain("Media/wedding plan.txt");
    expect(hitsOf(events)).toHaveLength(5);
  });
});
