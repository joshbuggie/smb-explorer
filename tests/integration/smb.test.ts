import net from "node:net";
import { afterAll, describe, expect, it } from "vitest";
import {
  listDirectory,
  listDirectoryWithLinks,
  listShares,
  openFile,
  SmbFailure,
  statFile,
  testConnection,
} from "@/lib/smb";
import { SHARE } from "./fixture";

/** The failure a call ends in, or a test failure when it succeeds. */
async function failureOf(call: Promise<unknown>): Promise<SmbFailure> {
  try {
    await call;
  } catch (err) {
    if (err instanceof SmbFailure) return err;
    throw err;
  }
  throw new Error("Expected the call to fail.");
}

const names = (entries: { name: string }[]) => entries.map((entry) => entry.name).sort();

describe("signing in", () => {
  it("accepts the right account", async () => {
    await expect(testConnection(SHARE)).resolves.toBeUndefined();
  });

  it("reports a wrong password as an authentication failure", async () => {
    const failure = await failureOf(testConnection({ ...SHARE, password: "not the password" }));
    expect(failure.kind).toBe("auth");
  });

  it("reports an unknown account the same way", async () => {
    const failure = await failureOf(testConnection({ ...SHARE, username: "nobody-here" }));
    expect(failure.kind).toBe("auth");
  });

  it("reports that guests are not let in", async () => {
    const failure = await failureOf(testConnection({ ...SHARE, username: "", password: "" }));
    expect(failure.kind).toBe("auth");
  });
});

describe("servers that cannot be used", () => {
  const servers: net.Server[] = [];
  afterAll(() => servers.forEach((server) => server.close()));

  const listen = (onConnection?: (socket: net.Socket) => void) =>
    new Promise<number>((resolve) => {
      const server = net.createServer(onConnection);
      servers.push(server);
      server.listen(0, "127.0.0.1", () => resolve((server.address() as net.AddressInfo).port));
    });

  it("tells a name that does not exist", async () => {
    const failure = await failureOf(testConnection({ ...SHARE, host: "no-such-nas.invalid" }));
    expect(failure).toMatchObject({ kind: "unreachable", reason: "unknown-host" });
  });

  it("tells a port nothing listens on", async () => {
    const port = await listen();
    await new Promise((resolve) => servers.pop()!.close(resolve));
    const failure = await failureOf(testConnection({ ...SHARE, host: "127.0.0.1", port }));
    expect(failure).toMatchObject({ kind: "unreachable", reason: "refused" });
  });

  it("tells a server that answers, but is not a file server", async () => {
    const port = await listen((socket) => {
      socket.on("error", () => {});
      socket.end("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
    });
    const failure = await failureOf(testConnection({ ...SHARE, host: "127.0.0.1", port }));
    expect(failure).toMatchObject({ kind: "unreachable", reason: "not-smb" });
  });
});

describe("listing", () => {
  it("lists the shares meant for people, not the hidden ones", async () => {
    expect(names(await listShares(SHARE))).toEqual(["Media"]);
  });

  it("can still open a hidden share by name", async () => {
    expect(await listDirectory(SHARE, ["Private$"])).toEqual([]);
  });

  it("lists a folder, without hidden files", async () => {
    const entries = await listDirectory(SHARE, ["Media"]);
    expect(names(entries)).toEqual(["Archive", "Empty", "Music", "Photos", "Videos", "Weird names", "notes.txt"]);
    expect(entries.find((entry) => entry.name === "Photos")).toMatchObject({ dir: true, size: 0 });
    const notes = entries.find((entry) => entry.name === "notes.txt")!;
    expect(notes).toMatchObject({ dir: false, size: 21 });
    expect(notes.mtime).toBeGreaterThan(Date.UTC(2020, 0, 1));
  });

  it("keeps names with spaces, accents and symbols intact", async () => {
    expect(names(await listDirectory(SHARE, ["Media", "Photos", "2025 Trip"]))).toEqual([
      "beach día 1.webp",
      "photo #2 100%.jpg",
    ]);
  });

  it("lists an empty folder as empty", async () => {
    expect(await listDirectory(SHARE, ["Media", "Empty"])).toEqual([]);
  });

  it("marks ordinary entries as not being links", async () => {
    const listed = await listDirectoryWithLinks(SHARE, ["Media"]);
    expect(listed.length).toBeGreaterThan(0);
    expect(listed.every((item) => item.link === false)).toBe(true);
  });

  it.each([
    [["Nope"], "not-found"],
    [["Media", "Nope"], "not-found"],
    [["Media", ".."], "not-found"],
    [["Media", "Photos/../.."], "not-found"],
    [["Media", "notes.txt"], "not-a-folder"],
    [["Media", "Archive", "Locked"], "denied"],
  ] as const)("fails for %j as %s", async (segments, kind) => {
    expect((await failureOf(listDirectory(SHARE, segments))).kind).toBe(kind);
  });
});

describe("files", () => {
  it("reports size and date", async () => {
    const info = await statFile(SHARE, ["Media", "notes.txt"]);
    expect(info.size).toBe(21);
    expect(info.mtime.getTime()).toBeGreaterThan(Date.UTC(2020, 0, 1));
  });

  it.each([
    [["Media", "missing.txt"], "not-found"],
    [["Media", "Photos"], "is-a-folder"],
    [["Media", "Archive", "Locked", "wedding secrets.txt"], "denied"],
  ] as const)("fails for %j as %s", async (segments, kind) => {
    expect((await failureOf(statFile(SHARE, segments))).kind).toBe(kind);
  });

  it("reads any part of a file", async () => {
    const file = await openFile(SHARE, ["Media", "notes.txt"]);
    try {
      expect((await file.read(0, 5)).toString()).toBe("hello");
      expect((await file.read(11, 3)).toString()).toBe("the");
      // Asking past the end returns what is left.
      expect((await file.read(15, 100)).toString()).toBe("share\n");
    } finally {
      await file.close();
      // Closing twice is harmless.
      await file.close();
    }
  });

  it("reads a large file in pieces that add up to its size", async () => {
    const path = ["Media", "Videos", "not really a video.avi"];
    const { size } = await statFile(SHARE, path);
    expect(size).toBe(5_000_000);
    const file = await openFile(SHARE, path);
    try {
      let total = 0;
      for (let at = 0; at < size; at += 1_500_000) total += (await file.read(at, 1_500_000)).length;
      expect(total).toBe(size);
    } finally {
      await file.close();
    }
  });
});
