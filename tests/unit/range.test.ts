import { describe, expect, it } from "vitest";
import { parseRange } from "@/lib/range";

describe("parseRange", () => {
  it("serves the whole file without a usable header", () => {
    expect(parseRange(undefined, 100)).toBeNull();
    expect(parseRange("", 100)).toBeNull();
    expect(parseRange("bytes=-", 100)).toBeNull();
    expect(parseRange("items=0-5", 100)).toBeNull();
    // Several ranges at once are not supported; the whole file is a valid answer.
    expect(parseRange("bytes=0-1,5-6", 100)).toBeNull();
  });

  it("reads a closed range", () => {
    expect(parseRange("bytes=0-9", 100)).toEqual({ start: 0, end: 9 });
    expect(parseRange(" bytes=5-5 ", 100)).toEqual({ start: 5, end: 5 });
  });

  it("reads an open-ended range, as a player seeking does", () => {
    expect(parseRange("bytes=90-", 100)).toEqual({ start: 90, end: 99 });
  });

  it("reads a suffix range", () => {
    expect(parseRange("bytes=-10", 100)).toEqual({ start: 90, end: 99 });
    expect(parseRange("bytes=-500", 100)).toEqual({ start: 0, end: 99 });
  });

  it("clips a range that runs past the end", () => {
    expect(parseRange("bytes=50-500", 100)).toEqual({ start: 50, end: 99 });
  });

  it.each([
    ["bytes=100-", 100],
    ["bytes=500-600", 100],
    ["bytes=5-2", 100],
    ["bytes=-0", 100],
    ["bytes=0-", 0],
    ["bytes=-5", 0],
    ["bytes=99999999999999999999-", 100],
  ])("%s of %d bytes cannot be satisfied", (header, size) => {
    expect(parseRange(header, size)).toBe("unsatisfiable");
  });
});
