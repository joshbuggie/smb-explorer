import { Suspense } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { HardDrive, LogOut, TriangleAlert } from "lucide-react";
import { disconnect } from "@/app/actions";
import { Breadcrumbs } from "@/components/breadcrumbs";
import { FileBrowser } from "@/components/file-browser";
import { browseHref, decodeSegments } from "@/lib/paths";
import { getSession, type Credentials } from "@/lib/session";
import { listDirectory, listShares, SmbFailure, type Entry } from "@/lib/smb";

// Every folder is read live from the share, so there is nothing to prerender.
export const instant = false;

export default function BrowsePage({ params }: PageProps<"/browse/[[...path]]">) {
  return (
    <Suspense fallback={<BrowseSkeleton />}>
      <Browse params={params} />
    </Suspense>
  );
}

async function Browse({ params }: Pick<PageProps<"/browse/[[...path]]">, "params">) {
  const session = await getSession();
  if (!session) redirect("/");

  const { path = [] } = await params;
  const segments = decodeSegments(path);

  let entries: Entry[] = [];
  let failure: SmbFailure | null = null;
  if (!segments) {
    failure = new SmbFailure("not-found", "That location does not exist on the server.");
  } else {
    try {
      entries =
        segments.length === 0
          ? await listShares(session)
          : await listDirectory(session, segments);
    } catch (err) {
      if (!(err instanceof SmbFailure)) throw err;
      failure = err;
    }
  }

  const shown = segments ?? [];
  return (
    <>
      <Header session={session} segments={shown} />
      <main className="mx-auto w-full max-w-5xl flex-1 px-3 pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:px-6">
        {failure ? (
          <Failure failure={failure} segments={shown} />
        ) : (
          <FileBrowser key={shown.join("/")} segments={shown} entries={entries} />
        )}
      </main>
    </>
  );
}

function Header({ session, segments }: { session: Credentials; segments: string[] }) {
  return (
    <header className="sticky top-0 z-10 border-b border-line bg-bg/85 pt-[env(safe-area-inset-top)] backdrop-blur">
      <div className="mx-auto flex w-full max-w-5xl items-center gap-3 px-3 py-2.5 sm:px-6">
        <Link
          href="/browse"
          className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-accent text-accent-fg"
          aria-label="All shares"
        >
          <HardDrive className="size-4.5" aria-hidden />
        </Link>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold leading-tight">{session.host}</p>
          <p className="truncate text-xs leading-tight text-muted">
            {session.domain ? `${session.domain}\\` : ""}
            {session.username}
          </p>
        </div>
        <form action={disconnect}>
          <button
            type="submit"
            className="flex h-9 items-center gap-2 rounded-lg border border-line px-3 text-sm font-medium text-muted transition-colors hover:bg-raised hover:text-text"
          >
            <LogOut className="size-4" aria-hidden />
            <span className="hidden sm:inline">Disconnect</span>
            <span className="sr-only sm:hidden">Disconnect</span>
          </button>
        </form>
      </div>
      <Breadcrumbs segments={segments} />
    </header>
  );
}

const FAILURE_TITLES: Record<SmbFailure["kind"], string> = {
  auth: "The server no longer accepts this sign-in",
  "not-found": "Nothing here",
  denied: "Access denied",
  unreachable: "Can’t reach the server",
  "not-a-folder": "That is a file",
  "is-a-folder": "That is a folder",
  other: "The server refused the request",
};

function Failure({ failure, segments }: { failure: SmbFailure; segments: string[] }) {
  const atRoot = segments.length === 0;
  const hint =
    failure.kind === "auth"
      ? "Disconnect and sign in again."
      : atRoot && failure.kind !== "unreachable"
        ? "This account may not be allowed to list shares. Disconnect and enter the share by name, like nas.local/Media."
        : failure.kind === "unreachable"
          ? "Check that the server is on and that this machine can reach it, then try again."
          : null;

  return (
    <div className="mx-auto mt-16 max-w-md text-center">
      <span className="mx-auto flex size-12 items-center justify-center rounded-full bg-danger/10 text-danger">
        <TriangleAlert className="size-6" aria-hidden />
      </span>
      <h1 className="mt-4 text-lg font-semibold">{FAILURE_TITLES[failure.kind]}</h1>
      <p className="mt-1.5 text-sm text-muted">{failure.message}</p>
      {hint ? <p className="mt-1.5 text-sm text-muted">{hint}</p> : null}
      <div className="mt-6 flex justify-center gap-3">
        {failure.kind === "unreachable" ? (
          <a
            href={browseHref(segments)}
            className="rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-accent-fg"
          >
            Try again
          </a>
        ) : null}
        {!atRoot ? (
          <Link
            href={browseHref(segments.slice(0, -1))}
            className="rounded-lg border border-line px-4 py-2 text-sm font-medium hover:bg-raised"
          >
            Go up a folder
          </Link>
        ) : null}
      </div>
    </div>
  );
}

function BrowseSkeleton() {
  return (
    <>
      <div className="border-b border-line pt-[env(safe-area-inset-top)]">
        <div className="mx-auto flex w-full max-w-5xl items-center gap-3 px-3 py-2.5 sm:px-6">
          <div className="size-9 rounded-lg bg-raised" />
          <div className="flex-1 space-y-1.5">
            <div className="h-3 w-32 rounded bg-raised" />
            <div className="h-2.5 w-20 rounded bg-raised" />
          </div>
        </div>
        <div className="mx-auto h-10 w-full max-w-5xl px-3 sm:px-6" />
      </div>
      <div
        className="mx-auto w-full max-w-5xl flex-1 animate-pulse px-3 pt-4 sm:px-6"
        role="status"
        aria-label="Loading folder"
      >
        {Array.from({ length: 8 }, (_, i) => (
          <div key={i} className="flex h-14 items-center gap-3 border-b border-line/60">
            <div className="size-9 rounded-lg bg-raised" />
            <div className="h-3 rounded bg-raised" style={{ width: `${30 + ((i * 17) % 40)}%` }} />
          </div>
        ))}
      </div>
    </>
  );
}
