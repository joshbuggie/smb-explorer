import { Suspense } from "react";
import { redirect } from "next/navigation";
import { HardDrive } from "lucide-react";
import { getAppLogin, getSession, hasAppAccess } from "@/lib/session";
import { signOut } from "./actions";
import { ConnectForm } from "./connect-form";
import { SignInForm } from "./sign-in-form";

export default function Home() {
  return (
    <main className="flex flex-1 items-center justify-center px-4 py-10 pb-[max(2.5rem,env(safe-area-inset-bottom))]">
      <div className="w-full max-w-md">
        <div className="mb-8 flex items-center gap-3">
          <span className="flex size-11 items-center justify-center rounded-xl bg-accent text-accent-fg">
            <HardDrive className="size-5" aria-hidden />
          </span>
          <div>
            <h1 className="text-xl font-semibold tracking-tight">SMB Explorer</h1>
            <p className="text-sm text-muted">Open a network share and play what is on it.</p>
          </div>
        </div>

        {/* Which form to show is only known once the request is looked at, so the
            placeholder is neither: an empty card of about the right size. */}
        <Suspense
          fallback={<div aria-hidden className="h-80 rounded-2xl border border-line bg-surface/60" />}
        >
          <ConnectOrContinue />
        </Suspense>

        <p className="mt-6 text-center text-xs leading-relaxed text-muted">
          What you open is streamed from the share exactly as stored, never transcoded or
          resized. Only the small previews in the list are made and kept on this server.
        </p>
      </div>
    </main>
  );
}

async function ConnectOrContinue() {
  const login = await getAppLogin();
  if (login !== "off" && !(await hasAppAccess())) {
    return <SignInForm setUp={login === "on"} />;
  }
  if (await getSession()) redirect("/browse");
  return (
    <>
      <ConnectForm />
      {login === "on" ? (
        <form action={signOut} className="mt-4 text-center text-sm text-muted">
          Signed in to SMB Explorer.{" "}
          <button type="submit" className="font-medium text-text underline underline-offset-2 hover:text-accent">
            Sign out
          </button>
        </form>
      ) : null}
    </>
  );
}
