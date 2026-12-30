import { describe, expect, it } from "vitest";
import { formatBytes, formatDate, plural } from "@/lib/format";

describe("formatBytes", () => {
  it.each([
    [0, "0 B"],
    [1023, "1023 B"],
    [1024, "1.0 KB"],
    [1536, "1.5 KB"],
    [100 * 1024, "100 KB"],
    [1.5 * 1024 ** 2, "1.5 MB"],
    [250 * 1024 ** 3, "250 GB"],
  ])("%d bytes is %s", (bytes, text) => {
    expect(formatBytes(bytes)).toBe(text);
  });
});

describe("formatDate", () => {
  const when = Date.UTC(2026, 11, 30, 12);

  it("uses the UTC calendar date before the page has hydrated", () => {
    expect(formatDate(when, false)).toBe("2026-12-30");
  });

  it("uses the reader's own format afterwards", () => {
    // The exact text depends on the machine's language; it only has to be there.
    expect(formatDate(when, true)).not.toBe("");
  });

  it("shows nothing when the server reports no date", () => {
    expect(formatDate(0, false)).toBe("");
    expect(formatDate(0, true)).toBe("");
  });
});

describe("plural", () => {
  it("picks the right form and groups thousands", () => {
    expect(plural(1, "file")).toBe("1 file");
    expect(plural(0, "file")).toBe("0 files");
    expect(plural(1234, "match", "matches")).toBe("1,234 matches");
  });
});
