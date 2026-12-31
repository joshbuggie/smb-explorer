"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { LoaderCircle, Lock, TriangleAlert } from "lucide-react";
import type { LoginAnswer } from "@/pages/api/login";

const inputClass =
  "block w-full rounded-lg border border-line bg-surface px-3 py-2.5 text-base text-text " +
  "placeholder:text-muted/70 outline-none transition-colors focus:border-accent focus:ring-2 focus:ring-accent/25";

const labelClass = "mb-1.5 block text-sm font-medium";

function waitText(seconds: number): string {
  if (seconds < 90) return `${seconds} second${seconds === 1 ? "" : "s"}`;
  return `${Math.ceil(seconds / 60)} minutes`;
}

/**
 * The app's own sign-in, shown before anything else when the app was given an
 * account. `setUp` is false when that account was only half configured, in
 * which case nobody can sign in and the form says why.
 */
export function SignInForm({ setUp }: { setUp: boolean }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!setUp) {
    return (
      <p
        role="alert"
        className="flex gap-2 rounded-2xl border border-danger/30 bg-danger/10 p-5 text-sm leading-relaxed text-danger"
      >
        <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
        <span>
          This app&rsquo;s sign-in is only half set up, so nobody can get in. Set both{" "}
          <code className="font-mono">APP_USERNAME</code> and <code className="font-mono">APP_PASSWORD</code>{" "}
          where the app runs, then restart it.
        </span>
      </p>
    );
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setPending(true);
    setError(null);
    try {
      const response = await fetch("/api/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: data.get("username"), password: data.get("password") }),
      });
      if (response.ok) {
        // The page is asked for again, now with the cookie, and shows what comes next.
        router.refresh();
        return;
      }
      const answer = (await response.json().catch(() => null)) as LoginAnswer | null;
      const retryAfter = answer && "retryAfter" in answer ? answer.retryAfter : undefined;
      setError(
        response.status === 429 && retryAfter
          ? `Too many wrong attempts. Try again in ${waitText(retryAfter)}.`
          : answer && "error" in answer
            ? answer.error
            : "Could not sign in. Try again.",
      );
    } catch {
      setError("Could not reach SMB Explorer. Check your connection and try again.");
    }
    setPending(false);
  }

  return (
    <form
      onSubmit={submit}
      className="space-y-4 rounded-2xl border border-line bg-surface/60 p-5 shadow-sm sm:p-6"
    >
      <p className="flex items-center gap-2 text-sm text-muted">
        <Lock className="size-4 shrink-0" aria-hidden />
        Sign in to SMB Explorer to continue.
      </p>

      <div>
        <label htmlFor="app-username" className={labelClass}>
          Username
        </label>
        <input
          id="app-username"
          name="username"
          required
          autoComplete="username"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          className={inputClass}
        />
      </div>
      <div>
        <label htmlFor="app-password" className={labelClass}>
          Password
        </label>
        <input
          id="app-password"
          name="password"
          type="password"
          required
          autoComplete="current-password"
          className={inputClass}
        />
      </div>

      {error ? (
        <p
          role="alert"
          className="flex gap-2 rounded-lg border border-danger/30 bg-danger/10 px-3 py-2.5 text-sm text-danger"
        >
          <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>{error}</span>
        </p>
      ) : null}

      <button
        type="submit"
        disabled={pending}
        className="flex w-full items-center justify-center gap-2 rounded-lg bg-accent px-4 py-3 text-base font-semibold text-accent-fg transition-opacity hover:opacity-90 disabled:opacity-60"
      >
        {pending ? <LoaderCircle className="size-4 animate-spin" aria-hidden /> : null}
        {pending ? "Signing in…" : "Sign in"}
      </button>
    </form>
  );
}
