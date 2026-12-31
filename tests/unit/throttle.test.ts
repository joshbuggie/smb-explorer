import { describe, expect, it } from "vitest";
import { createThrottle } from "@/lib/throttle";

const SECOND = 1000;
const MINUTE = 60 * SECOND;

function setUp(options: Parameters<typeof createThrottle>[0] = {}) {
  const clock = { at: 1_000_000 };
  const throttle = createThrottle({ now: () => clock.at, ...options });
  const fail = (source: string, times: number) => {
    for (let i = 0; i < times; i++) throttle.failed(source);
  };
  return { clock, throttle, fail };
}

describe("throttle", () => {
  it("lets anyone try at first", () => {
    const { throttle } = setUp();
    expect(throttle.waitFor("a")).toBe(0);
  });

  it("allows a few slips before making a source wait", () => {
    const { throttle, fail } = setUp();
    fail("a", 4);
    expect(throttle.waitFor("a")).toBe(0);
    fail("a", 1);
    expect(throttle.waitFor("a")).toBe(30 * SECOND);
  });

  it("counts the wait down, then lets the source try again", () => {
    const { clock, throttle, fail } = setUp();
    fail("a", 5);
    clock.at += 10 * SECOND;
    expect(throttle.waitFor("a")).toBe(20 * SECOND);
    clock.at += 20 * SECOND;
    expect(throttle.waitFor("a")).toBe(0);
  });

  it("doubles the wait with each further wrong attempt, up to a quarter of an hour", () => {
    const { clock, throttle } = setUp({ overallLimit: 1000 });
    const waits: number[] = [];
    for (let i = 0; i < 12; i++) {
      clock.at += throttle.waitFor("a");
      throttle.failed("a");
      waits.push(throttle.waitFor("a"));
    }
    expect(waits.slice(0, 4)).toEqual([0, 0, 0, 0]);
    expect(waits.slice(4, 9)).toEqual([30, 60, 120, 240, 480].map((s) => s * SECOND));
    expect(waits.slice(9)).toEqual([15 * MINUTE, 15 * MINUTE, 15 * MINUTE]);
  });

  it("keeps sources apart", () => {
    const { throttle, fail } = setUp();
    fail("a", 6);
    expect(throttle.waitFor("a")).toBeGreaterThan(0);
    expect(throttle.waitFor("b")).toBe(0);
  });

  it("starts a source afresh once it gets in", () => {
    const { throttle, fail } = setUp();
    fail("a", 4);
    throttle.succeeded("a");
    fail("a", 4);
    expect(throttle.waitFor("a")).toBe(0);
  });

  it("forgets a source that has been quiet for an hour", () => {
    const { clock, throttle, fail } = setUp();
    fail("a", 4);
    clock.at += 61 * MINUTE;
    fail("a", 4);
    expect(throttle.waitFor("a")).toBe(0);
  });

  it("does not forget one that keeps trying", () => {
    const { clock, throttle } = setUp({ overallLimit: 1000 });
    for (let i = 0; i < 4; i++) {
      throttle.failed("a");
      clock.at += 50 * MINUTE;
    }
    throttle.failed("a");
    expect(throttle.waitFor("a")).toBeGreaterThan(0);
  });

  it("makes everyone wait when wrong attempts pour in from many sources", () => {
    const { clock, throttle } = setUp();
    // One guess each from thirty sources never reaches any single source's limit.
    for (let i = 0; i < 29; i++) throttle.failed(`source-${i}`);
    expect(throttle.waitFor("newcomer")).toBe(0);
    clock.at += 1 * MINUTE;
    throttle.failed("source-29");
    // Thirty within five minutes; the oldest stop counting four minutes from now.
    expect(throttle.waitFor("newcomer")).toBe(4 * MINUTE);
    clock.at += 4 * MINUTE;
    expect(throttle.waitFor("newcomer")).toBe(0);
  });

  it("holds a steady flood to the overall rate", () => {
    const { clock, throttle } = setUp();
    let allowed = 0;
    // A guesser with a fresh source every second, for an hour.
    for (let second = 0; second < 3600; second++) {
      const source = `fresh-${second}`;
      if (throttle.waitFor(source) === 0) {
        throttle.failed(source);
        allowed++;
      }
      clock.at += SECOND;
    }
    // Thirty per five minutes.
    expect(allowed).toBeLessThanOrEqual(30 * 12);
    expect(allowed).toBeGreaterThan(30 * 11);
  });

  it("remembers only so many sources", () => {
    const { throttle, fail } = setUp({ maxSources: 3, overallLimit: 1000 });
    fail("a", 5);
    fail("b", 5);
    fail("c", 5);
    expect(throttle.waitFor("a")).toBeGreaterThan(0);
    fail("d", 5);
    // The one whose last wrong attempt is oldest made room.
    expect(throttle.waitFor("a")).toBe(0);
    expect(throttle.waitFor("d")).toBeGreaterThan(0);
  });
});
