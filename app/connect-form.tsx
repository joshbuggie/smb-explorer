"use client";

import { useActionState, useEffect, useRef } from "react";
import { LoaderCircle, TriangleAlert } from "lucide-react";
import { connect, type ConnectState } from "./actions";

const inputClass =
  "block w-full rounded-lg border border-line bg-surface px-3 py-2.5 text-base text-text " +
  "placeholder:text-muted/70 outline-none transition-colors focus:border-accent focus:ring-2 focus:ring-accent/25";

const labelClass = "mb-1.5 block text-sm font-medium";

const initialState: ConnectState = {};

export function ConnectForm() {
  const [state, action, pending] = useActionState(connect, initialState);
  const alert = useRef<HTMLParagraphElement>(null);

  // On a phone the on-screen keyboard is still up when the answer arrives and
  // can cover the error, so the page moves to keep it in the part that shows.
  useEffect(() => {
    const message = alert.current;
    if (!message) return;
    const viewport = window.visualViewport;
    const top = viewport?.offsetTop ?? 0;
    const bottom = top + (viewport?.height ?? window.innerHeight);
    const box = message.getBoundingClientRect();
    const margin = 16;
    if (box.bottom > bottom - margin) {
      window.scrollBy({ top: box.bottom - bottom + margin, behavior: "smooth" });
    } else if (box.top < top + margin) {
      window.scrollBy({ top: box.top - top - margin, behavior: "smooth" });
    }
  }, [state]);

  return (
    <form
      action={action}
      className="space-y-4 rounded-2xl border border-line bg-surface/60 p-5 shadow-sm sm:p-6"
    >
      <div>
        <label htmlFor="address" className={labelClass}>
          Server or share
        </label>
        <input
          id="address"
          name="address"
          required
          defaultValue={state.values?.address}
          placeholder="nas.local/Media"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          inputMode="url"
          aria-describedby="address-hint"
          className={`${inputClass} font-mono`}
        />
        <p id="address-hint" className="mt-1.5 text-xs text-muted">
          A name or IP address. Add a share to open it directly, or leave it off to pick from the
          server&rsquo;s shares.
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="username" className={labelClass}>
            Username
          </label>
          <input
            id="username"
            name="username"
            defaultValue={state.values?.username}
            placeholder="guest"
            autoComplete="username"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            className={inputClass}
          />
        </div>
        <div>
          <label htmlFor="password" className={labelClass}>
            Password
          </label>
          <input
            id="password"
            name="password"
            type="password"
            autoComplete="current-password"
            className={inputClass}
          />
        </div>
      </div>

      <details className="group" open={Boolean(state.values?.domain)}>
        <summary className="cursor-pointer text-sm text-muted select-none hover:text-text">
          Domain or workgroup
        </summary>
        <div className="mt-2">
          <label htmlFor="domain" className="sr-only">
            Domain or workgroup
          </label>
          <input
            id="domain"
            name="domain"
            defaultValue={state.values?.domain}
            placeholder="Leave empty for local accounts"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            className={inputClass}
          />
        </div>
      </details>

      {state.error ? (
        <p
          ref={alert}
          role="alert"
          className="flex gap-2 rounded-lg border border-danger/30 bg-danger/10 px-3 py-2.5 text-sm text-danger"
        >
          <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>{state.error}</span>
        </p>
      ) : null}

      <button
        type="submit"
        disabled={pending}
        className="flex w-full items-center justify-center gap-2 rounded-lg bg-accent px-4 py-3 text-base font-semibold text-accent-fg transition-opacity hover:opacity-90 disabled:opacity-60"
      >
        {pending ? <LoaderCircle className="size-4 animate-spin" aria-hidden /> : null}
        {pending ? "Connecting…" : "Connect"}
      </button>
    </form>
  );
}
