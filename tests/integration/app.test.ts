import { createHash } from "node:crypto";
import http from "node:http";
import { describe, expect, inject, it } from "vitest";
import { browseHref, fileHref, searchHref, thumbHref } from "@/lib/paths";
import type { SearchEvent } from "@/lib/search";
import { COOKIE_NAME, seal } from "@/lib/session-cookie";
import { openFile, statFile } from "@/lib/smb";
import { SHARE } from "./fixture";

const baseUrl = inject("baseUrl");
// The app under test seals its cookies with this secret; with it, a test can
// make the cookie a signed-in browser would hold.
process.env.SESSION_SECRET = inject("sessionSecret");
const signedIn = `${COOKIE_NAME}=${seal(SHARE)}`;

type Options = { method?: string; headers?: Record<string, string>; cookie?: string | null };

function request(path: string, { method = "GET", headers = {}, cookie = signedIn }: Options = {}) {
  return fetch(baseUrl + path, {
    method,
    redirect: "manual",
    headers: cookie ? { cookie, ...headers } : headers,
  });
}

const bytes = async (response: Response) => Buffer.from(await response.arrayBuffer());

/** Sends a path exactly as written; `fetch` would tidy up dot segments first. */
function rawGet(path: string): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const url = new URL(baseUrl);
    http
      .get({ host: url.hostname, port: url.port, path, headers: { cookie: signedIn } }, (response) => {
        let body = "";
        response.setEncoding("utf8");
        response.on("data", (chunk) => (body += chunk));
        response.on("end", () => resolve({ status: response.statusCode ?? 0, body }));
      })
      .on("error", reject);
  });
}

const NOTES = fileHref(["Media", "notes.txt"]);
const NOTES_TEXT = "hello from the share\n";

describe("pages", () => {
  it("shows the sign-in form", async () => {
    const response = await request("/", { cookie: null });
    expect(response.status).toBe(200);
    expect(await response.text()).toContain("SMB Explorer");
  });

  it("lists a folder for a signed-in browser", async () => {
    const response = await request(browseHref(["Media"]));
    expect(response.status).toBe(200);
    const html = await response.text();
    for (const name of ["Photos", "Videos", "Music", "notes.txt"]) expect(html).toContain(name);
    expect(html).not.toContain(".hidden-file");
  });

  it("sends a browser that is not signed in back to the form, showing nothing", async () => {
    const response = await request(browseHref(["Media"]), { cookie: null });
    const html = await response.text();
    expect(html).not.toContain("notes.txt");
    expect(html).not.toContain("Videos");
    const redirected =
      (response.status >= 300 && response.status < 400 && response.headers.get("location") === "/") ||
      /http-equiv="refresh" content="\d+;url=\/"/.test(html);
    expect(redirected).toBe(true);
  });

  it("does not accept a made-up cookie", async () => {
    const response = await request(browseHref(["Media"]), { cookie: `${COOKIE_NAME}=${"A".repeat(120)}` });
    expect(await response.text()).not.toContain("notes.txt");
  });
});

describe("file endpoint", () => {
  it("sends a file whole, with its real length and nothing done to it", async () => {
    const response = await request(NOTES);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-length")).toBe(String(NOTES_TEXT.length));
    expect(response.headers.get("content-encoding")).toBeNull();
    expect(response.headers.get("accept-ranges")).toBe("bytes");
    expect(response.headers.get("cache-control")).toContain("no-transform");
    expect(response.headers.get("etag")).toMatch(/^W\/"[0-9a-f]+-[0-9a-f]+"$/);
    expect(await response.text()).toBe(NOTES_TEXT);
  });

  it("delivers a large file byte for byte as it is on the share", async () => {
    const path = ["Media", "Videos", "not really a video.avi"];
    const response = await request(fileHref(path));
    const served = await bytes(response);

    const { size } = await statFile(SHARE, path);
    const file = await openFile(SHARE, path);
    const stored = createHash("sha256");
    try {
      for (let at = 0; at < size; at += 1024 * 1024) stored.update(await file.read(at, 1024 * 1024));
    } finally {
      await file.close();
    }

    expect(response.headers.get("content-length")).toBe(String(size));
    expect(served.length).toBe(size);
    expect(createHash("sha256").update(served).digest("hex")).toBe(stored.digest("hex"));
  });

  it("answers range requests, which is how players seek", async () => {
    const first = await request(NOTES, { headers: { range: "bytes=0-4" } });
    expect(first.status).toBe(206);
    expect(first.headers.get("content-range")).toBe("bytes 0-4/21");
    expect(first.headers.get("content-length")).toBe("5");
    expect(await first.text()).toBe("hello");

    const tail = await request(NOTES, { headers: { range: "bytes=-6" } });
    expect(tail.status).toBe(206);
    expect(tail.headers.get("content-range")).toBe("bytes 15-20/21");
    expect(await tail.text()).toBe("share\n");

    const rest = await request(NOTES, { headers: { range: "bytes=11-" } });
    expect(rest.status).toBe(206);
    expect(await rest.text()).toBe("the share\n");
  });

  it("seeks inside a video", async () => {
    const response = await request(fileHref(["Media", "Videos", "clip 720p.mp4"]), {
      headers: { range: "bytes=1000000-1000999" },
    });
    expect(response.status).toBe(206);
    expect(response.headers.get("content-type")).toBe("video/mp4");
    expect(response.headers.get("content-range")).toMatch(/^bytes 1000000-1000999\/\d+$/);
    expect((await bytes(response)).length).toBe(1000);
  });

  it("refuses a range outside the file", async () => {
    const response = await request(NOTES, { headers: { range: "bytes=21-" } });
    expect(response.status).toBe(416);
    expect(response.headers.get("content-range")).toBe("bytes */21");
  });

  it("lets the browser reuse a copy it already has", async () => {
    const etag = (await request(NOTES, { method: "HEAD" })).headers.get("etag")!;
    const response = await request(NOTES, { headers: { "if-none-match": etag } });
    expect(response.status).toBe(304);
    expect(await response.text()).toBe("");
  });

  it("ignores a range worked out against an older version of the file", async () => {
    const response = await request(NOTES, { headers: { range: "bytes=0-4", "if-range": 'W/"stale"' } });
    expect(response.status).toBe(200);
    expect(await response.text()).toBe(NOTES_TEXT);
  });

  it("answers HEAD with the headers and no body", async () => {
    const response = await request(NOTES, { method: "HEAD" });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-length")).toBe("21");
    expect(await response.text()).toBe("");
  });

  it("names media types so the browser plays them in place", async () => {
    const cases: [string[], string][] = [
      [["Media", "Videos", "clip 720p.mp4"], "video/mp4"],
      [["Media", "Videos", "short.webm"], "video/webm"],
      [["Media", "Music", "tone.mp3"], "audio/mpeg"],
      [["Media", "Photos", "IMG_0001.jpg"], "image/jpeg"],
      [["Media", "Photos", "2025 Trip", "beach día 1.webp"], "image/webp"],
      [["Media", "Photos", "2025 Trip", "photo #2 100%.jpg"], "image/jpeg"],
    ];
    for (const [path, type] of cases) {
      const response = await request(fileHref(path), { method: "HEAD" });
      expect([path.at(-1), response.status]).toEqual([path.at(-1), 200]);
      expect(response.headers.get("content-type")).toBe(type);
      expect(response.headers.get("content-disposition")).toMatch(/^inline;/);
    }
  });

  it("offers media as a download when asked", async () => {
    const response = await request(fileHref(["Media", "Videos", "clip 720p.mp4"], true), { method: "HEAD" });
    expect(response.headers.get("content-disposition")).toBe("attachment; filename*=UTF-8''clip%20720p.mp4");
  });

  it("never lets a file from the share run as a page of this site", async () => {
    const page = await request(fileHref(["Media", "Weird names", "page.html"]), { method: "HEAD" });
    expect(page.headers.get("content-type")).toBe("application/octet-stream");
    expect(page.headers.get("content-disposition")).toMatch(/^attachment;/);
    expect(page.headers.get("x-content-type-options")).toBe("nosniff");

    const drawing = await request(fileHref(["Media", "Weird names", "vector.svg"]), { method: "HEAD" });
    expect(drawing.headers.get("content-type")).toBe("image/svg+xml");
    expect(drawing.headers.get("content-security-policy")).toMatch(/^sandbox;/);
  });

  it("requires a session", async () => {
    expect((await request(NOTES, { cookie: null })).status).toBe(401);
    expect((await request(NOTES, { cookie: `${COOKIE_NAME}=forged` })).status).toBe(401);
  });

  it("passes on the server's refusal of a wrong password", async () => {
    const cookie = `${COOKIE_NAME}=${seal({ ...SHARE, password: "not the password" })}`;
    expect((await request(NOTES, { cookie })).status).toBe(401);
  });

  it("answers 404 for what is not a file", async () => {
    for (const path of [["Media", "missing.txt"], ["Media", "Photos"], ["Media"], ["Nope", "x.txt"]]) {
      const response = await request(fileHref(path));
      expect([path.join("/"), response.status]).toEqual([path.join("/"), 404]);
    }
  });

  it("answers 403 for a file the account may not read", async () => {
    const response = await request(fileHref(["Media", "Archive", "Locked", "wedding secrets.txt"]));
    expect(response.status).toBe(403);
  });

  it("resolves dot segments the way every URL is resolved, to a file that can be asked for anyway", async () => {
    // Either spelling is fine: the tidy path's own answer, or a refusal.
    for (const path of ["/api/file/Media/Photos/%2e%2e/notes.txt", "/api/file/Media/Photos/../notes.txt"]) {
      const response = await rawGet(path);
      if (response.status === 200) expect(response.body, path).toBe(NOTES_TEXT);
      else expect([400, 404], `${path} answered ${response.status}`).toContain(response.status);
    }
  });

  it("cannot be made to climb above the shares", async () => {
    for (const path of [
      "/api/file/Media/%2e%2e/%2e%2e/%2e%2e/%2e%2e/etc/passwd",
      "/api/file/%2e%2e/%2e%2e/package.json",
      "/api/file/../../package.json",
    ]) {
      const response = await rawGet(path);
      expect([400, 404], `${path} answered ${response.status}`).toContain(response.status);
      expect(response.body, path).not.toMatch(/root:|"dependencies"/);
    }
  });

  it("refuses names that smuggle in a separator or an encoded dot segment", async () => {
    for (const path of [
      "/api/file/Media/Photos%2F..%2Fnotes.txt",
      "/api/file/Media/Photos%5C..%5Cnotes.txt",
      "/api/file/Media/Photos/..%5Cnotes.txt",
      "/api/file/Media/Photos/%252e%252e/notes.txt",
      "/api/file/Media/Photos/%00/notes.txt",
    ]) {
      const response = await rawGet(path);
      expect([400, 404], `${path} answered ${response.status}`).toContain(response.status);
      expect(response.body, path).not.toContain("hello from the share");
    }
  });

  it("allows only reading", async () => {
    for (const method of ["POST", "PUT", "DELETE"]) {
      const response = await request(NOTES, { method });
      expect([method, response.status]).toEqual([method, 405]);
    }
  });
});

describe("thumbnail endpoint", () => {
  const camera = (name: string) => ["Media", "Photos", "Camera", name];

  it("serves the preview stored inside a photo, untouched", async () => {
    const path = camera("DSC_0001.jpg");
    const response = await request(thumbHref(path, "v1"));
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/jpeg");
    expect(response.headers.get("cache-control")).toBe("private, max-age=31536000, immutable, no-transform");
    const preview = await bytes(response);
    expect(response.headers.get("content-length")).toBe(String(preview.length));
    expect(preview.subarray(0, 2).toString("hex")).toBe("ffd8");
    expect(preview.length).toBeLessThan(20_000);

    // Every byte of the answer is a run of bytes from the photo itself.
    const photo = await bytes(await request(fileHref(path)));
    expect(photo.includes(preview)).toBe(true);
  });

  it("adds only the photo's orientation to a preview taken sideways", async () => {
    const path = camera("DSC_0002 portrait.jpg");
    const preview = await bytes(await request(thumbHref(path, "v1")));
    expect(preview.subarray(0, 12).toString("hex")).toBe("ffd8ffe10022457869660000");
    expect(preview[30]).toBe(6);

    const photo = await bytes(await request(fileHref(path)));
    expect(photo.includes(preview.subarray(38))).toBe(true);
  });

  it("does not ask the browser to keep an answer that has no version", async () => {
    const response = await request(`/api/thumb/${camera("DSC_0001.jpg").map(encodeURIComponent).join("/")}`);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-cache, no-transform");
  });

  it("answers HEAD without a body", async () => {
    const response = await request(thumbHref(camera("DSC_0001.jpg"), "v1"), { method: "HEAD" });
    expect(response.status).toBe(200);
    expect(Number(response.headers.get("content-length"))).toBeGreaterThan(64);
    expect(await response.text()).toBe("");
  });

  it("has no preview for photos without one, and makes none", async () => {
    for (const path of [
      camera("DSC_0003 no preview.jpg"),
      ["Media", "Photos", "IMG_0001.jpg"],
      ["Media", "Photos", "IMG_0010 portrait.png"],
      ["Media", "Videos", "clip 720p.mp4"],
    ]) {
      const response = await request(thumbHref(path, "v1"));
      expect([path.at(-1), response.status]).toEqual([path.at(-1), 404]);
    }
  });

  it("answers 404 for a photo that is not there and 401 without a session", async () => {
    expect((await request(thumbHref(camera("missing.jpg"), "v1"))).status).toBe(404);
    expect((await request(thumbHref(camera("DSC_0001.jpg"), "v1"), { cookie: null })).status).toBe(401);
  });
});

describe("search endpoint", () => {
  async function search(folder: string[], query: string) {
    const response = await request(searchHref(folder, query));
    const events = (await response.text())
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as SearchEvent);
    const hits = events.flatMap((event) =>
      event.type === "hit" ? [`${event.folder.join("/")}/${event.entry.name}`] : [],
    );
    const done = events.find((event) => event.type === "done");
    return { response, events, hits: hits.sort(), done };
  }

  it("finds names in the folders below, as lines of JSON", async () => {
    const { response, hits, done, events } = await search(["Media"], "wedding");
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/x-ndjson; charset=utf-8");
    expect(hits).toEqual([
      "Media/Archive/2019/Wedding",
      "Media/Archive/2019/Wedding/wedding video.mp4",
      "Media/Archive/2020/Notes/wedding guest list.txt",
    ]);
    expect(events.at(-1)).toBe(done);
    expect(done).toMatchObject({ hits: 3, stopped: null });
  });

  it("says how many folders it could not open, and shows nothing from them", async () => {
    const { hits, done } = await search(["Media"], "secrets");
    expect(hits).toEqual([]);
    expect(done).toMatchObject({ skipped: 1 });
  });

  it("ignores case", async () => {
    expect((await search(["Media"], "WEDDING")).hits).toHaveLength(3);
  });

  it("searches below the folder it was started in only", async () => {
    const { hits } = await search(["Media", "Archive", "2019"], "wedding");
    expect(hits).toEqual(["Media/Archive/2019/Wedding/wedding video.mp4"]);
    expect((await search(["Media", "Photos"], "wedding")).hits).toEqual([]);
  });

  it("can start from the list of shares", async () => {
    const { hits } = await search([], "tenth");
    expect(hits).toEqual(["Media/Music/Album/10 Tenth.mp3"]);
  });

  it("reports a starting folder that does not exist as unreadable", async () => {
    const { done } = await search(["Media", "Nope"], "wedding");
    expect(done).toMatchObject({ folders: 0, hits: 0, skipped: 1 });
  });

  it("turns down searches that are too short, too long or malformed", async () => {
    expect((await request(searchHref(["Media"], "a"))).status).toBe(400);
    expect((await request(searchHref(["Media"], "x".repeat(101)))).status).toBe(400);
    expect((await request("/api/search?path=Media")).status).toBe(400);
    expect((await request("/api/search?q=wedding&path=Media/..")).status).toBe(404);
  });

  it("requires a session and allows only GET", async () => {
    expect((await request(searchHref(["Media"], "wedding"), { cookie: null })).status).toBe(401);
    expect((await request(searchHref(["Media"], "wedding"), { method: "POST" })).status).toBe(405);
  });
});
