import { Suspense } from "react";
import { redirect } from "next/navigation";
import { HardDrive } from "lucide-react";
import { getSession } from "@/lib/session";
import { ConnectForm } from "./connect-form";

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

        {/* The form is the fallback too, so it is on screen before the session check finishes. */}
        <Suspense fallback={<ConnectForm />}>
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
  if (await getSession()) redirect("/browse");
  return <ConnectForm />;
}
