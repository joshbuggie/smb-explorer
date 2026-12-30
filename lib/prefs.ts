"use client";

import { useCallback, useSyncExternalStore } from "react";

/**
 * Small choices that should outlive a page load (sort order, list or grid),
 * kept in the browser's local storage. Every component using the same key
 * updates together.
 */

const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function read(key: string, fallback: string): string {
  try {
    return window.localStorage.getItem(key) ?? fallback;
  } catch {
    return fallback;
  }
}

function write(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Storage is unavailable (private mode); the choice lasts until reload.
  }
  for (const listener of listeners) listener();
}

/** The stored value for `key`. The server and the first client render see `fallback`. */
export function usePref(key: string, fallback: string): [string, (value: string) => void] {
  const value = useSyncExternalStore(
    subscribe,
    () => read(key, fallback),
    () => fallback,
  );
  const set = useCallback((next: string) => write(key, next), [key]);
  return [value, set];
}

const noSubscription = () => () => {};

/** False during server rendering and hydration, true afterwards. */
export function useHydrated(): boolean {
  return useSyncExternalStore(
    noSubscription,
    () => true,
    () => false,
  );
}
