import { describe, expect, it } from "vitest";
import {
  browseHref,
  decodeSegments,
  describeAddressProblem,
  fileHref,
  isSafeSegment,
  parseShareAddress,
  searchHref,
  thumbHref,
  viewHref,
} from "@/lib/paths";

describe("parseShareAddress", () => {
  it("reads a bare server name", () => {
    expect(parseShareAddress("nas.local")).toEqual({ host: "nas.local", port: 445, path: [] });
  });

  it("reads a share and folders", () => {
    expect(parseShareAddress("nas.local/Media/Photos")).toEqual({
      host: "nas.local",
      port: 445,
      path: ["Media", "Photos"],
    });
  });

  it("reads smb:// and cifs:// addresses with a port", () => {
    expect(parseShareAddress("smb://nas.local:4450/Media/Photos")).toEqual({
      host: "nas.local",
      port: 4450,
      path: ["Media", "Photos"],
    });
    expect(parseShareAddress("CIFS://nas")?.host).toBe("nas");
  });

  it("reads Windows-style addresses", () => {
    expect(parseShareAddress("\\\\nas\\Media")).toEqual({ host: "nas", port: 445, path: ["Media"] });
  });

  it("reads bracketed IPv6 addresses", () => {
    expect(parseShareAddress("[fe80::1]:4450/Media")).toEqual({
      host: "fe80::1",
      port: 4450,
      path: ["Media"],
    });
    expect(parseShareAddress("[::1]")).toEqual({ host: "::1", port: 445, path: [] });
  });

  it("trims, skips empty parts and decodes percent-encoding", () => {
    expect(parseShareAddress("  nas//My%20Share/ ")).toEqual({
      host: "nas",
      port: 445,
      path: ["My Share"],
    });
  });

  it("keeps folder names with spaces or a stray percent sign as typed", () => {
    expect(parseShareAddress("nas/My Share/100%")?.path).toEqual(["My Share", "100%"]);
  });

  it.each(["", "   ", "smb://", "user@nas/Media", "my nas", "nas:0", "nas:99999", "nas/..", "nas/a/../b", "nas/%2e%2e"])(
    "turns down %j",
    (address) => {
      expect(parseShareAddress(address)).toBeNull();
    },
  );
});

describe("describeAddressProblem", () => {
  it("explains a username in the address", () => {
    expect(describeAddressProblem("smb://user@nas/Media")).toMatch(/Username field/);
  });

  it("explains an impossible port", () => {
    expect(describeAddressProblem("nas:99999")).toMatch(/^99999 is not a valid port/);
  });

  it("explains a space in the server name", () => {
    expect(describeAddressProblem("my nas/Media")).toMatch(/cannot contain spaces/);
  });

  it("falls back to a general hint", () => {
    expect(describeAddressProblem("nas/..")).toMatch(/^Enter the server as a name or address/);
  });
});

describe("isSafeSegment", () => {
  it.each(["Photos", "2025 Trip", "día", "a..b", "...", "100%"])("accepts %j", (name) => {
    expect(isSafeSegment(name)).toBe(true);
  });

  it.each(["", ".", "..", "a/b", "a\\b", "a\0b"])("rejects %j", (name) => {
    expect(isSafeSegment(name)).toBe(false);
  });
});

describe("decodeSegments", () => {
  it("decodes each part once", () => {
    expect(decodeSegments(["Media", "2025%20Trip", "photo%20%232%20100%25.jpg"])).toEqual([
      "Media",
      "2025 Trip",
      "photo #2 100%.jpg",
    ]);
    expect(decodeSegments([])).toEqual([]);
  });

  it.each([["%E0%A4%A"], [".."], ["%2e%2e"], ["a%2Fb"], ["a%5Cb"], ["Media", ""], ["a%00b"]])(
    "rejects %j",
    (...parts) => {
      expect(decodeSegments(parts)).toBeNull();
    },
  );
});

describe("links", () => {
  const awkward = ["Media", "2025 Trip", "photo #2 100%.jpg"];

  it("encodes every part of a path", () => {
    expect(browseHref([])).toBe("/browse");
    expect(browseHref(awkward)).toBe("/browse/Media/2025%20Trip/photo%20%232%20100%25.jpg");
    expect(fileHref(awkward)).toBe("/api/file/Media/2025%20Trip/photo%20%232%20100%25.jpg");
    expect(fileHref(awkward, true)).toBe("/api/file/Media/2025%20Trip/photo%20%232%20100%25.jpg?download=1");
    expect(thumbHref(["Media", "a b.jpg"], "1-2")).toBe("/api/thumb/Media/a%20b.jpg?v=1-2");
    expect(viewHref(["Media", "Videos"], "clip 1.mp4")).toBe("/browse/Media/Videos?view=clip%201.mp4");
  });

  it("produces paths that decode back to the same names", () => {
    const pathname = new URL(fileHref(awkward), "http://x").pathname;
    expect(decodeSegments(pathname.replace("/api/file/", "").split("/"))).toEqual(awkward);
  });

  it("carries a search query and folder that survive the round trip", () => {
    const folder = ["Media", "2025 Trip", "día & más"];
    const url = new URL(searchHref(folder, "a&b=c d"), "http://x");
    expect(url.pathname).toBe("/api/search");
    expect(url.searchParams.get("q")).toBe("a&b=c d");
    expect(decodeSegments(url.searchParams.get("path")!.split("/"))).toEqual(folder);
  });
});
