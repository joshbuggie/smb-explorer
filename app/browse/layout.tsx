import { Suspense } from "react";
import { PlayerProvider } from "@/components/player";

// The audio player lives here, above the folder pages, so it keeps playing
// while the page underneath changes from one folder to the next.
//
// The Suspense boundary is here for the same reason. A boundary that stays
// shows its skeleton only for the first folder; after that the folder on
// screen stays until the next one has been read.
export default function BrowseLayout({ children }: { children: React.ReactNode }) {
  return (
    <PlayerProvider>
      <Suspense fallback={<BrowseSkeleton />}>{children}</Suspense>
    </PlayerProvider>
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
