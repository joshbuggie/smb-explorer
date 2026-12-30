import { PlayerProvider } from "@/components/player";

// The audio player lives here, above the folder pages, so it keeps playing
// while the page underneath changes from one folder to the next.
export default function BrowseLayout({ children }: { children: React.ReactNode }) {
  return <PlayerProvider>{children}</PlayerProvider>;
}
