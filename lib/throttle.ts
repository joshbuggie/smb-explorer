/**
 * Slows down guessing at the app's password. Each wrong attempt is counted
 * against where it came from; after a few, that source has to wait, longer
 * each time. A second, higher limit counts wrong attempts from everywhere,
 * for a guesser who pretends to be many sources.
 */

export type ThrottleOptions = {
  now?: () => number;
  /** Wrong attempts a source may make before it has to wait. */
  free?: number;
  /** The first wait; each further wrong attempt doubles it. */
  baseMs?: number;
  maxMs?: number;
  /** A source with no wrong attempt for this long starts afresh. */
  forgetMs?: number;
  /** Wrong attempts from all sources together, within `overallWindowMs`, before everyone waits. */
  overallLimit?: number;
  overallWindowMs?: number;
  /** Sources remembered at once; beyond this the oldest are dropped. */
  maxSources?: number;
};

export type Throttle = {
  /** How long this source must still wait, in milliseconds; 0 when it may try now. */
  waitFor(source: string): number;
  failed(source: string): void;
  succeeded(source: string): void;
};

export function createThrottle({
  now = Date.now,
  free = 5,
  baseMs = 30_000,
  maxMs = 15 * 60_000,
  forgetMs = 60 * 60_000,
  overallLimit = 30,
  overallWindowMs = 5 * 60_000,
  maxSources = 10_000,
}: ThrottleOptions = {}): Throttle {
  const sources = new Map<string, { failures: number; last: number; until: number }>();
  /** When each recent wrong attempt happened, oldest first. */
  let recent: number[] = [];

  function overallWait(at: number): number {
    recent = recent.filter((time) => at - time < overallWindowMs);
    if (recent.length < overallLimit) return 0;
    // Until enough of them are old enough to no longer count.
    return recent[recent.length - overallLimit] + overallWindowMs - at;
  }

  return {
    waitFor(source) {
      const at = now();
      const entry = sources.get(source);
      let wait = 0;
      if (entry) {
        if (at - entry.last >= forgetMs) sources.delete(source);
        else wait = Math.max(0, entry.until - at);
      }
      return Math.max(wait, overallWait(at));
    },

    failed(source) {
      const at = now();
      const known = sources.get(source);
      const entry = known && at - known.last < forgetMs ? known : { failures: 0, last: at, until: 0 };
      entry.failures++;
      entry.last = at;
      if (entry.failures >= free) {
        entry.until = at + Math.min(maxMs, baseMs * 2 ** Math.min(entry.failures - free, 30));
      }
      // Re-inserting keeps the map ordered by latest wrong attempt.
      sources.delete(source);
      sources.set(source, entry);
      if (sources.size > maxSources) {
        const oldest = sources.keys().next();
        if (!oldest.done) sources.delete(oldest.value);
      }
      recent.push(at);
      if (recent.length > overallLimit * 4) recent = recent.slice(-overallLimit * 2);
    },

    succeeded(source) {
      sources.delete(source);
    },
  };
}

const globals = globalThis as typeof globalThis & { __smbxLoginThrottle?: Throttle };

/** The one throttle for the app's sign-in. */
export function loginThrottle(): Throttle {
  globals.__smbxLoginThrottle ??= createThrottle();
  return globals.__smbxLoginThrottle;
}
