"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Download, FileWarning, ListVideo, LoaderCircle, X } from "lucide-react";
import { formatBytes } from "@/lib/format";
import { extensionOf, mediaKind } from "@/lib/media";
import { fileHref } from "@/lib/paths";
import { usePref } from "@/lib/prefs";
import { VIEWER_FADE_OUT_MS } from "@/lib/transitions";
import type { Entry } from "@/lib/smb";
import { usePlayer } from "./player";
import { ZoomableImage } from "./zoomable-image";

type Props = {
  segments: string[];
  /** The folder's photos and videos, in the order shown. */
  items: Entry[];
  index: number;
  /** Closed already, and still on screen only to fade out. */
  closing: boolean;
  onClose: () => void;
  onStep: (delta: number) => void;
  /** The fade out is over. */
  onClosed: () => void;
};

const AUTO_NEXT_KEY = "smbx.autonext";

/** How long a video may sit on its metadata without showing a first frame. */
const STALL_DELAY = 6000;
const WATCHED_EVENTS = ["loadedmetadata", "durationchange", "play", "pause", "loadeddata", "canplay", "error"];

export function Viewer({ segments, items, index, closing, onClose, onStep, onClosed }: Props) {
  const item = items[index];
  const path = [...segments, item.name];
  const hasPrevious = index > 0;
  const hasNext = index < items.length - 1;
  const dialog = useRef<HTMLDivElement>(null);
  const isVideo = mediaKind(item.name) === "video";
  const player = usePlayer();

  // After a video ends, the next video in the folder can start by itself.
  const [autoNextPref, setAutoNextPref] = usePref(AUTO_NEXT_KEY, "off");
  const autoNext = autoNextPref === "on";
  const nextVideo = items.findIndex((entry, i) => i > index && mediaKind(entry.name) === "video");

  useEffect(() => {
    if (closing) return;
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
  }, [closing, onClose, onStep]);

  // While open, the page behind must not scroll, and focus returns to the
  // row that opened the viewer once it closes.
  useEffect(() => {
    if (closing) return;
    const previousFocus = document.activeElement;
    const root = document.documentElement;
    const previousOverflow = root.style.overflow;
    root.style.overflow = "hidden";
    dialog.current?.focus();
    return () => {
      root.style.overflow = previousOverflow;
      if (previousFocus instanceof HTMLElement) previousFocus.focus({ preventScroll: true });
    };
  }, [closing]);

  // A closed viewer fades out in silence, then goes.
  useEffect(() => {
    if (!closing) return;
    dialog.current?.querySelector("video")?.pause();
    const timer = setTimeout(onClosed, VIEWER_FADE_OUT_MS);
    return () => clearTimeout(timer);
  }, [closing, onClosed]);

  // The photo being left stays underneath until the next one has loaded, so
  // one fades into the other with no black in between.
  const src = fileHref(path);
  const [shown, setShown] = useState({ src, isVideo });
  const [ghost, setGhost] = useState<{ src: string; fading: boolean } | null>(null);
  if (shown.src !== src) {
    setShown({ src, isVideo });
    setGhost(shown.isVideo || isVideo ? null : { src: shown.src, fading: false });
  }
  const fadeGhost = useCallback(() => {
    setGhost((current) => (current && !current.fading ? { ...current, fading: true } : current));
  }, []);

  // Fetch the photo that comes next, so flipping to it is immediate. Only one
  // ahead: these are full-size originals.
  const upcoming = items[index + 1];
  const upcomingSrc =
    upcoming && mediaKind(upcoming.name) === "image" ? fileHref([...segments, upcoming.name]) : null;
  useEffect(() => {
    if (!upcomingSrc) return;
    const preload = new window.Image();
    preload.src = upcomingSrc;
  }, [upcomingSrc]);

  const circleButton =
    "flex size-11 shrink-0 items-center justify-center rounded-full hover:bg-white/15";

  return (
    <div
      ref={dialog}
      role="dialog"
      aria-modal="true"
      aria-label={item.name}
      tabIndex={-1}
      inert={closing}
      className={`fixed inset-0 z-50 flex flex-col bg-black text-white outline-none ${
        closing ? "viewer-closing" : "viewer"
      }`}
    >
      <div className="flex shrink-0 items-center gap-1 px-1.5 pt-[max(0.375rem,env(safe-area-inset-top))] pb-1.5 pl-[max(0.375rem,env(safe-area-inset-left))] pr-[max(0.375rem,env(safe-area-inset-right))]">
        <button type="button" onClick={onClose} aria-label="Close" className={circleButton}>
          <X className="size-5" aria-hidden />
        </button>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">{item.name}</p>
          <p className="truncate text-xs text-white/60">
            {index + 1} of {items.length} · {formatBytes(item.size)}
          </p>
        </div>
        {isVideo && nextVideo >= 0 ? (
          <button
            type="button"
            onClick={() => setAutoNextPref(autoNext ? "off" : "on")}
            aria-pressed={autoNext}
            aria-label="Play the next video automatically"
            title="Play the next video automatically"
            className={`${circleButton} ${autoNext ? "bg-white/20 text-white" : "text-white/50"}`}
          >
            <ListVideo className="size-5" aria-hidden />
          </button>
        ) : null}
        <a
          href={fileHref(path, true)}
          download={item.name}
          aria-label={`Download ${item.name}`}
          className={circleButton}
        >
          <Download className="size-5" aria-hidden />
        </a>
      </div>

      <div className="relative flex min-h-0 flex-1 items-center justify-center pb-[env(safe-area-inset-bottom)]">
        {ghost ? (
          <div
            aria-hidden
            className="pointer-events-none absolute inset-0 flex items-center justify-center overflow-hidden"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              key={ghost.src}
              src={ghost.src}
              alt=""
              draggable={false}
              onAnimationEnd={() => setGhost(null)}
              className={`max-h-full max-w-full object-contain ${ghost.fading ? "photo-out" : ""}`}
            />
          </div>
        ) : null}
        {/* Videos share one player element: a phone lets the element that was
            started by a tap go on to the next video without another tap. */}
        <Stage
          key={isVideo ? "video" : item.name}
          name={item.name}
          src={src}
          downloadHref={fileHref(path, true)}
          onStep={onStep}
          onSettled={fadeGhost}
          onPlay={player.pause}
          onEnded={() => {
            if (autoNext && nextVideo >= 0) onStep(nextVideo - index);
          }}
        />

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

function Stage({
  name,
  src,
  downloadHref,
  onStep,
  onSettled,
  onPlay,
  onEnded,
}: {
  name: string;
  src: string;
  downloadHref: string;
  onStep: (delta: number) => void;
  /** The file has loaded, or turned out not to load. */
  onSettled: () => void;
  onPlay: () => void;
  onEnded: () => void;
}) {
  const isVideo = mediaKind(name) === "video";
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const [stuck, setStuck] = useState(false);

  // The same Stage shows one video after another; each starts with a clean slate.
  const [shown, setShown] = useState(src);
  if (shown !== src) {
    setShown(src);
    setLoaded(false);
    setFailed(false);
    setStuck(false);
  }

  useEffect(() => {
    if (loaded || failed) onSettled();
  }, [loaded, failed, onSettled]);

  // When the page is opened straight onto a file, the browser can finish (or
  // give up on) loading it before React attaches its event handlers, so the
  // element's current state is checked once on mount as well.
  const checkImage = useCallback((img: HTMLImageElement | null) => {
    if (!img?.complete) return;
    if (img.naturalWidth > 0) setLoaded(true);
    else setFailed(true);
  }, []);

  // A browser that cannot decode a video does not always report an error:
  // Safari reads the file's size and length, then waits forever on a black
  // frame. So a video that has its metadata, was asked to play (or has nothing
  // to play at all), and still shows no first frame gets a notice. The player
  // stays in place, and the notice goes away if the video does start.
  const video = useRef<HTMLVideoElement | null>(null);
  const watchVideo = useCallback((element: HTMLVideoElement | null) => {
    video.current = element;
    if (!element) return;
    if (element.error) {
      setFailed(true);
      return;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    let started = false;
    const hasFrame = () => element.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA;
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
        element.readyState === HTMLMediaElement.HAVE_METADATA &&
        !element.error &&
        (!element.paused || element.duration === 0);
      if (!waiting) {
        settle();
        return;
      }
      timer ??= setTimeout(() => {
        timer = undefined;
        if (!hasFrame() && !element.error) setStuck(true);
      }, STALL_DELAY);
    };
    // A new file in the same player: watch for its first frame afresh.
    const restart = () => {
      started = false;
      settle();
    };
    for (const event of WATCHED_EVENTS) element.addEventListener(event, check);
    element.addEventListener("emptied", restart);
    check();
    return () => {
      video.current = null;
      clearTimeout(timer);
      for (const event of WATCHED_EVENTS) element.removeEventListener(event, check);
      element.removeEventListener("emptied", restart);
    };
  }, []);

  // Start each video that arrives in the player. Refused when no tap led
  // here (a link opened straight onto a video); the controls then wait.
  useEffect(() => {
    if (isVideo) video.current?.play().catch(() => {});
  }, [isVideo, src]);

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

  if (isVideo) {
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
          onPlay={onPlay}
          onEnded={onEnded}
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

  return (
    <>
      {!loaded ? (
        <LoaderCircle className="absolute size-8 animate-spin text-white/50" aria-label="Loading" />
      ) : null}
      <ZoomableImage
        src={src}
        alt={name}
        visible={loaded}
        check={checkImage}
        onStep={onStep}
        onLoad={() => setLoaded(true)}
        onError={() => setFailed(true)}
      />
    </>
  );
}
