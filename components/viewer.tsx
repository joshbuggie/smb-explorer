"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Download, FileWarning, LoaderCircle, Music, X } from "lucide-react";
import { formatBytes } from "@/lib/format";
import { extensionOf, mediaKind } from "@/lib/media";
import { fileHref } from "@/lib/paths";
import type { Entry } from "@/lib/smb";

type Props = {
  segments: string[];
  items: Entry[];
  index: number;
  onClose: () => void;
  onStep: (delta: number) => void;
};

const SWIPE_DISTANCE = 60;
/** How long a video may sit on its metadata without showing a first frame. */
const STALL_DELAY = 6000;
const WATCHED_EVENTS = ["loadedmetadata", "durationchange", "play", "pause", "loadeddata", "canplay", "error"];

export function Viewer({ segments, items, index, onClose, onStep }: Props) {
  const item = items[index];
  const path = [...segments, item.name];
  const hasPrevious = index > 0;
  const hasNext = index < items.length - 1;
  const dialog = useRef<HTMLDivElement>(null);
  const swipeStart = useRef<{ x: number; y: number } | null>(null);
  const isImage = mediaKind(item.name) === "image";

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
      } else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        // Inside the player the arrow keys seek.
        if (e.target instanceof HTMLMediaElement) return;
        onStep(e.key === "ArrowLeft" ? -1 : 1);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, onStep]);

  // While open, the page behind must not scroll, and focus returns to the
  // row that opened the viewer once it closes.
  useEffect(() => {
    const previousFocus = document.activeElement;
    const root = document.documentElement;
    const previousOverflow = root.style.overflow;
    root.style.overflow = "hidden";
    dialog.current?.focus();
    return () => {
      root.style.overflow = previousOverflow;
      if (previousFocus instanceof HTMLElement) previousFocus.focus({ preventScroll: true });
    };
  }, []);

  return (
    <div
      ref={dialog}
      role="dialog"
      aria-modal="true"
      aria-label={item.name}
      tabIndex={-1}
      className="fixed inset-0 z-50 flex flex-col bg-black text-white outline-none"
    >
      <div className="flex shrink-0 items-center gap-1 px-1.5 pt-[max(0.375rem,env(safe-area-inset-top))] pb-1.5 pl-[max(0.375rem,env(safe-area-inset-left))] pr-[max(0.375rem,env(safe-area-inset-right))]">
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="flex size-11 shrink-0 items-center justify-center rounded-full hover:bg-white/15"
        >
          <X className="size-5" aria-hidden />
        </button>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">{item.name}</p>
          <p className="truncate text-xs text-white/60">
            {index + 1} of {items.length} · {formatBytes(item.size)}
          </p>
        </div>
        <a
          href={fileHref(path, true)}
          download={item.name}
          aria-label={`Download ${item.name}`}
          className="flex size-11 shrink-0 items-center justify-center rounded-full hover:bg-white/15"
        >
          <Download className="size-5" aria-hidden />
        </a>
      </div>

      <div
        className="relative flex min-h-0 flex-1 items-center justify-center pb-[env(safe-area-inset-bottom)]"
        onPointerDown={(e) => {
          swipeStart.current =
            isImage && e.pointerType === "touch" ? { x: e.clientX, y: e.clientY } : null;
        }}
        onPointerUp={(e) => {
          const start = swipeStart.current;
          swipeStart.current = null;
          if (!start) return;
          const dx = e.clientX - start.x;
          const dy = e.clientY - start.y;
          if (Math.abs(dx) > SWIPE_DISTANCE && Math.abs(dx) > Math.abs(dy) * 1.5) {
            onStep(dx < 0 ? 1 : -1);
          }
        }}
        onPointerCancel={() => {
          swipeStart.current = null;
        }}
      >
        <Stage key={item.name} name={item.name} src={fileHref(path)} downloadHref={fileHref(path, true)} />

        {hasPrevious ? (
          <button
            type="button"
            onClick={() => onStep(-1)}
            aria-label="Previous"
            className="absolute top-1/2 left-2 flex size-11 -translate-y-1/2 items-center justify-center rounded-full bg-black/50 backdrop-blur hover:bg-black/75 sm:left-4"
          >
            <ChevronLeft className="size-6" aria-hidden />
          </button>
        ) : null}
        {hasNext ? (
          <button
            type="button"
            onClick={() => onStep(1)}
            aria-label="Next"
            className="absolute top-1/2 right-2 flex size-11 -translate-y-1/2 items-center justify-center rounded-full bg-black/50 backdrop-blur hover:bg-black/75 sm:right-4"
          >
            <ChevronRight className="size-6" aria-hidden />
          </button>
        ) : null}
      </div>
    </div>
  );
}

function Stage({ name, src, downloadHref }: { name: string; src: string; downloadHref: string }) {
  const kind = mediaKind(name);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);

  // When the page is opened straight onto a file, the browser can finish (or
  // give up on) loading it before React attaches its event handlers, so the
  // element's current state is checked once on mount as well.
  const checkImage = useCallback((img: HTMLImageElement | null) => {
    if (!img?.complete) return;
    if (img.naturalWidth > 0) setLoaded(true);
    else setFailed(true);
  }, []);
  const checkPlayer = useCallback((player: HTMLMediaElement | null) => {
    if (player?.error) setFailed(true);
  }, []);

  // A browser that cannot decode a video does not always report an error:
  // Safari reads the file's size and length, then waits forever on a black
  // frame. So a video that has its metadata, was asked to play (or has nothing
  // to play at all), and still shows no first frame gets a notice. The player
  // stays in place, and the notice goes away if the video does start.
  const [stuck, setStuck] = useState(false);
  const watchVideo = useCallback((video: HTMLVideoElement | null) => {
    if (!video) return;
    if (video.error) {
      setFailed(true);
      return;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    let started = false;
    const hasFrame = () => video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA;
    const settle = () => {
      clearTimeout(timer);
      timer = undefined;
      setStuck(false);
    };
    const check = () => {
      // Only the first frame is watched; later waits are ordinary buffering.
      if (started) return;
      if (hasFrame()) {
        started = true;
        settle();
        return;
      }
      const waiting =
        video.readyState === HTMLMediaElement.HAVE_METADATA &&
        !video.error &&
        (!video.paused || video.duration === 0);
      if (!waiting) {
        settle();
        return;
      }
      timer ??= setTimeout(() => {
        timer = undefined;
        if (!hasFrame() && !video.error) setStuck(true);
      }, STALL_DELAY);
    };
    for (const event of WATCHED_EVENTS) video.addEventListener(event, check);
    check();
    return () => {
      clearTimeout(timer);
      for (const event of WATCHED_EVENTS) video.removeEventListener(event, check);
    };
  }, []);

  if (failed) {
    const extension = extensionOf(name).toUpperCase();
    return (
      <div className="max-w-sm px-16 text-center sm:px-6">
        <FileWarning className="mx-auto size-10 text-white/50" aria-hidden />
        <p className="mt-4 font-medium">This browser can’t play this file</p>
        <p className="mt-1.5 text-sm text-white/60">
          Files are streamed exactly as stored, and this browser cannot open this{" "}
          {extension ? `${extension} file` : "format"}. Download it to use another app.
        </p>
        <a
          href={downloadHref}
          download={name}
          className="mt-5 inline-flex items-center gap-2 rounded-lg bg-white px-4 py-2 text-sm font-semibold text-black"
        >
          <Download className="size-4" aria-hidden />
          Download
        </a>
      </div>
    );
  }

  if (kind === "video") {
    return (
      <>
        <video
          ref={watchVideo}
          src={src}
          controls
          autoPlay
          playsInline
          preload="metadata"
          onError={() => setFailed(true)}
          className="max-h-full max-w-full outline-none"
        />
        {stuck ? (
          <div
            role="status"
            className="absolute top-3 left-1/2 flex w-[calc(100%-1.5rem)] max-w-sm -translate-x-1/2 items-start gap-3 rounded-xl bg-neutral-900 p-3.5 ring-1 ring-white/15"
          >
            <FileWarning className="mt-0.5 size-5 shrink-0 text-white/60" aria-hidden />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium">This video isn’t starting</p>
              <p className="mt-1 text-sm text-white/60">
                The file loaded, but this browser may not be able to decode the video inside it.
                Download it to use another app.
              </p>
              <a
                href={downloadHref}
                download={name}
                className="mt-3 inline-flex items-center gap-2 rounded-lg bg-white px-3 py-1.5 text-sm font-semibold text-black"
              >
                <Download className="size-4" aria-hidden />
                Download
              </a>
            </div>
          </div>
        ) : null}
      </>
    );
  }

  if (kind === "audio") {
    return (
      <div className="flex w-full max-w-md flex-col items-center gap-6 px-6">
        <span className="flex size-24 items-center justify-center rounded-3xl bg-white/10">
          <Music className="size-10 text-white/70" aria-hidden />
        </span>
        <audio ref={checkPlayer} src={src} controls autoPlay onError={() => setFailed(true)} className="w-full" />
      </div>
    );
  }

  return (
    <>
      {!loaded ? (
        <LoaderCircle className="absolute size-8 animate-spin text-white/50" aria-label="Loading" />
      ) : null}
      {/* A plain <img>: next/image would resize and re-encode the original. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        ref={checkImage}
        src={src}
        alt={name}
        draggable={false}
        onLoad={() => setLoaded(true)}
        onError={() => setFailed(true)}
        className={`max-h-full max-w-full touch-pan-y object-contain transition-opacity duration-150 select-none ${loaded ? "opacity-100" : "opacity-0"}`}
      />
    </>
  );
}
