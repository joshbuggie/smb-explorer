import { afterEach, describe, expect, it, vi } from "vitest";
import { failureStatus, limiter, segmentsAfter } from "@/lib/api";
import { SmbFailure, type FailureKind } from "@/lib/smb";

afterEach(() => vi.restoreAllMocks());

describe("segmentsAfter", () => {
  it("decodes the path after the route prefix once", () => {
    expect(segmentsAfter("/api/file/Media/2025%20Trip/photo%20%232%20100%25.jpg?download=1", "/api/file/")).toEqual([
      "Media",
      "2025 Trip",
      "photo #2 100%.jpg",
    ]);
  });

  it("does not decode twice, so a percent sign in a name stays one", () => {
    expect(segmentsAfter("/api/file/Media/%252e%252e", "/api/file/")).toEqual(["Media", "%2e%2e"]);
  });

  it.each([
    "/api/file/Media/%2e%2e/secret.txt",
    "/api/file/Media/../secret.txt",
    "/api/file/Media/a%2F..%2Fb",
    "/api/file/Media/a%5C..%5Cb",
    "/api/file/Media/%00",
    "/api/file/Media/%E0%A4%A",
  ])("refuses %s", (url) => {
    expect(segmentsAfter(url, "/api/file/")).toBeNull();
  });

  it("refuses a URL for another route", () => {
    expect(segmentsAfter("/api/thumb/Media/a.jpg", "/api/file/")).toBeNull();
  });

  it("returns no segments when the path is empty", () => {
    expect(segmentsAfter("/api/file/", "/api/file/")).toEqual([]);
  });
});

describe("failureStatus", () => {
  it.each<[FailureKind, number]>([
    ["not-found", 404],
    ["is-a-folder", 404],
    ["not-a-folder", 404],
    ["denied", 403],
    ["auth", 401],
    ["unreachable", 502],
    ["other", 502],
  ])("answers a %s failure with %d", (kind, status) => {
    expect(failureStatus(new SmbFailure(kind, "what happened"))).toEqual({ status, message: "what happened" });
  });

  it("keeps the details of an unexpected error to the server log", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const answer = failureStatus(new Error("internal detail with a path /srv/secret"));
    expect(answer.status).toBe(500);
    expect(answer.message).not.toContain("secret");
    expect(log).toHaveBeenCalledOnce();
  });
});

describe("limiter", () => {
  const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 1));

  it("runs at most the given number of tasks at once and returns each result", async () => {
    const queue = limiter(3);
    let running = 0;
    let most = 0;
    const results = await Promise.all(
      Array.from({ length: 12 }, (_, i) =>
        queue(async () => {
          most = Math.max(most, ++running);
          await tick();
          running--;
          return i * 2;
        }),
      ),
    );
    expect(most).toBe(3);
    expect(results).toEqual(Array.from({ length: 12 }, (_, i) => i * 2));
  });

  it("does not let a newcomer jump in while a place is being handed over", async () => {
    const queue = limiter(1);
    let running = 0;
    let most = 0;
    const task = async () => {
      most = Math.max(most, ++running);
      await tick();
      running--;
    };
    let firstWork!: Promise<void>;
    const first = queue(() => (firstWork = task()));
    const second = queue(task);
    // Arrives in the instant after the first task's work ends, between the
    // limiter giving up the place and the waiting task taking it.
    const third = firstWork.then(() => queue(task));
    await Promise.all([first, second, third]);
    expect(most).toBe(1);
  });

  it("frees the place of a task that fails", async () => {
    const queue = limiter(1);
    await expect(queue(async () => Promise.reject(new Error("nope")))).rejects.toThrow("nope");
    await expect(queue(async () => "next")).resolves.toBe("next");
  });
});
