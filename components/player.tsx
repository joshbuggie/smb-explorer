"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { Music, Pause, Play, SkipBack, SkipForward, X } from "lucide-react";
import { fileHref } from "@/lib/paths";
import type { Entry } from "@/lib/smb";

export type Track = { folder: string[]; entry: Entry };
type Queue = { tracks: Track[]; index: number };

type PlayerApi = {
  /** The track that is loaded, playing or paused. */
  current: Track | null;
  playing: boolean;
  /** Replaces the queue and starts playing `tracks[index]`. */
  play: (tracks: Track[], index: number) => void;
  pause: () => void;
};

const IDLE: PlayerApi = { current: null, playing: false, play: () => {}, pause: () => {} };
const PlayerContext = createContext<PlayerApi>(IDLE);

export function usePlayer(): PlayerApi {
  return useContext(PlayerContext);
}

/** After this many unplayable tracks in a row the queue stops instead of racing to its end. */
const MAX_FAILURES = 3;

function titleOf(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(0, dot) : name;
}

function clock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const whole = Math.floor(seconds);
  const minutes = Math.floor(whole / 60);
  const hours = Math.floor(minutes / 60);
  const ss = String(whole % 60).padStart(2, "0");
  return hours > 0 ? `${hours}:${String(minutes % 60).padStart(2, "0")}:${ss}` : `${minutes}:${ss}`;
}

/**
 * Plays audio from the share in a bar at the bottom of the screen. It sits
 * above the folder pages, so music carries on while you browse, and it works
 * through a folder's tracks one after another.
 *
 * There is one <audio> element for the whole queue. Phones only let a page
 * start sound from a tap, but allow the element that was tapped into life to
 * move on to the next track by itself, also with the screen locked.
 */
export function PlayerProvider({ children }: { children: React.ReactNode }) {
  const audio = useRef<HTMLAudioElement>(null);
  const queueRef = useRef<Queue | null>(null);
  const failures = useRef(0);
  const [queue, setQueue] = useState<Queue | null>(null);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [note, setNote] = useState<string | null>(null);

  const load = useCallback((next: Queue) => {
    const element = audio.current;
    if (!element) return;
    queueRef.current = next;
    setQueue(next);
    setTime(0);
    setDuration(0);
    const track = next.tracks[next.index];
    element.src = fileHref([...track.folder, track.entry.name]);
    // Refused when no tap led here; the bar then shows a play button.
    element.play().catch(() => {});
  }, []);

  const step = useCallback(
    (delta: number): boolean => {
      const current = queueRef.current;
      if (!current) return false;
      const index = current.index + delta;
      if (index < 0 || index >= current.tracks.length) return false;
      load({ tracks: current.tracks, index });
      return true;
    },
    [load],
  );

  const play = useCallback(
    (tracks: Track[], index: number) => {
      if (!tracks[index]) return;
      failures.current = 0;
      setNote(null);
      load({ tracks, index });
    },
    [load],
  );

  const pause = useCallback(() => audio.current?.pause(), []);

  const toggle = useCallback(() => {
    const element = audio.current;
    if (!element) return;
    if (element.paused) element.play().catch(() => {});
    else element.pause();
  }, []);

  const close = useCallback(() => {
    const element = audio.current;
    queueRef.current = null;
    setQueue(null);
    setPlaying(false);
    setNote(null);
    if (!element) return;
    element.pause();
    element.removeAttribute("src");
    element.load();
  }, []);

  const previous = useCallback(() => {
    const element = audio.current;
    if (!element) return;
    // Like every music player: early in a track goes back one, later restarts it.
    if (element.currentTime > 3 || !step(-1)) element.currentTime = 0;
  }, [step]);

  const onEnded = () => {
    failures.current = 0;
    setNote(null);
    if (!step(1)) setPlaying(false);
  };

  const onError = () => {
    const current = queueRef.current;
    if (!current) return;
    const name = current.tracks[current.index].entry.name;
    failures.current++;
    if (failures.current < MAX_FAILURES && step(1)) {
      setNote(`Skipped “${name}”: this browser can’t play it.`);
    } else {
      setPlaying(false);
      setNote(`This browser can’t play “${name}”.`);
    }
  };

  const track = queue ? queue.tracks[queue.index] : null;
  const hasNext = queue !== null && queue.index < queue.tracks.length - 1;

  // Lock-screen and headphone controls.
  useEffect(() => {
    if (typeof navigator === "undefined" || !("mediaSession" in navigator)) return;
    const session = navigator.mediaSession;
    const handle = (action: MediaSessionAction, handler: MediaSessionActionHandler | null) => {
      try {
        session.setActionHandler(action, handler);
      } catch {
        // This browser does not offer that control.
      }
    };
    if (!track) {
      session.metadata = null;
      for (const action of ["play", "pause", "previoustrack", "nexttrack", "seekto"] as const) {
        handle(action, null);
      }
      return;
    }
    session.metadata = new MediaMetadata({
      title: titleOf(track.entry.name),
      album: track.folder[track.folder.length - 1] ?? "",
    });
    handle("play", () => void audio.current?.play().catch(() => {}));
    handle("pause", () => audio.current?.pause());
    handle("previoustrack", previous);
    handle("nexttrack", hasNext ? () => void step(1) : null);
    handle("seekto", (details) => {
      if (audio.current && typeof details.seekTime === "number") {
        audio.current.currentTime = details.seekTime;
      }
    });
  }, [track, hasNext, previous, step]);

  const api = useMemo<PlayerApi>(
    () => ({ current: track, playing, play, pause }),
    [track, playing, play, pause],
  );

  const buttonClass =
    "flex size-10 shrink-0 items-center justify-center rounded-full text-text transition-colors " +
    "hover:bg-raised disabled:text-muted/40 disabled:hover:bg-transparent";

  return (
    <PlayerContext.Provider value={api}>
      {children}
      <audio
        ref={audio}
        preload="metadata"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onPlaying={() => {
          failures.current = 0;
        }}
        onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)}
        onDurationChange={(e) => {
          const length = e.currentTarget.duration;
          setDuration(Number.isFinite(length) ? length : 0);
        }}
        onEnded={onEnded}
        onError={onError}
      />
      {queue && track ? (
        <>
          {/* Keeps the end of the page clear of the bar. */}
          <div aria-hidden className="h-24 shrink-0" />
          <section
            aria-label="Audio player"
            className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-surface/95 pb-[env(safe-area-inset-bottom)] backdrop-blur"
            // Its own layer while a folder slides, so the list passes behind it.
            style={{ viewTransitionName: "player-bar" }}
          >
            <input
              type="range"
              aria-label="Position"
              min={0}
              max={duration || 0}
              step={0.1}
              value={Math.min(time, duration || 0)}
              disabled={!duration}
              onChange={(e) => {
                const position = Number(e.target.value);
                setTime(position);
                if (audio.current) audio.current.currentTime = position;
              }}
              className="block h-5 w-full cursor-pointer accent-accent disabled:cursor-default"
            />
            <div className="mx-auto flex w-full max-w-5xl items-center gap-1.5 px-3 pb-2 sm:px-6">
              <span className="hidden size-10 shrink-0 items-center justify-center rounded-lg bg-kind-audio/12 text-kind-audio min-[400px]:flex">
                <Music className="size-4.5" aria-hidden />
              </span>
              <div className="min-w-0 flex-1 px-1.5">
                <p className="truncate text-sm font-medium">{titleOf(track.entry.name)}</p>
                <p className="truncate text-xs text-muted tabular-nums" aria-live="polite">
                  {note ??
                    `${queue.index + 1} of ${queue.tracks.length} · ${clock(time)} / ${clock(duration)}`}
                </p>
              </div>
              <button type="button" onClick={previous} aria-label="Previous track" className={buttonClass}>
                <SkipBack className="size-4.5" aria-hidden />
              </button>
              <button
                type="button"
                onClick={toggle}
                aria-label={playing ? "Pause" : "Play"}
                className="flex size-11 shrink-0 items-center justify-center rounded-full bg-accent text-accent-fg transition-opacity hover:opacity-90"
              >
                {playing ? (
                  <Pause className="size-5" aria-hidden />
                ) : (
                  <Play className="size-5 translate-x-px" aria-hidden />
                )}
              </button>
              <button
                type="button"
                onClick={() => step(1)}
                disabled={!hasNext}
                aria-label="Next track"
                className={buttonClass}
              >
                <SkipForward className="size-4.5" aria-hidden />
              </button>
              <button type="button" onClick={close} aria-label="Close player" className={buttonClass}>
                <X className="size-4.5" aria-hidden />
              </button>
            </div>
          </section>
        </>
      ) : null}
    </PlayerContext.Provider>
  );
}
