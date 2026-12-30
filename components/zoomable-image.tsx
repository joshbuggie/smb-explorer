"use client";

import { useCallback, useEffect, useRef, useState } from "react";

type Point = { x: number; y: number };
type View = { scale: number; x: number; y: number };

type Gesture =
  | { kind: "swipe" | "pan"; id: number; start: Point; origin: Point; touch: boolean; moved: boolean }
  | { kind: "pinch"; distance: number; scale: number; middle: Point };

const SWIPE_DISTANCE = 60;
/** Touches that start this close to the left edge belong to the browser's back gesture. */
const EDGE_GUARD = 24;
const TAP_SLOP = 8;
const DOUBLE_TAP_MS = 300;
const DOUBLE_TAP_DISTANCE = 32;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/**
 * A photo that fills its frame and can be zoomed: pinch or double-tap on a
 * touch screen, the wheel or a double-click with a mouse, and + / - / 0 on a
 * keyboard. The zoom is a transform of the original picture in the browser.
 * While the photo is not zoomed, a sideways swipe steps to its neighbours.
 */
export function ZoomableImage({
  src,
  alt,
  onStep,
  onLoad,
  onError,
  check,
  visible,
}: {
  src: string;
  alt: string;
  onStep: (delta: number) => void;
  onLoad: () => void;
  onError: () => void;
  /** Called with the element once, to catch a load that finished before hydration. */
  check: (img: HTMLImageElement | null) => void;
  visible: boolean;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const image = useRef<HTMLImageElement>(null);
  const view = useRef<View>({ scale: 1, x: 0, y: 0 });
  const pointers = useRef(new Map<number, Point>());
  const gesture = useRef<Gesture | null>(null);
  const lastTap = useRef<{ time: number; at: Point } | null>(null);
  const [zoomed, setZoomed] = useState(false);

  /** The largest useful zoom: one picture pixel per CSS pixel, and never less than 4x. */
  const maxScale = useCallback(() => {
    const img = image.current;
    if (!img || !img.offsetWidth) return 4;
    return clamp(img.naturalWidth / img.offsetWidth, 4, 12);
  }, []);

  const apply = useCallback(
    (next: View, animate = false) => {
      const img = image.current;
      const box = frame.current;
      if (!img || !box) return;
      const scale = clamp(next.scale, 1, maxScale());
      // The picture may move only as far as it overflows the frame.
      const limitX = Math.max(0, (img.offsetWidth * scale - box.clientWidth) / 2);
      const limitY = Math.max(0, (img.offsetHeight * scale - box.clientHeight) / 2);
      const x = clamp(next.x, -limitX, limitX);
      const y = clamp(next.y, -limitY, limitY);
      view.current = { scale, x, y };
      img.style.transition = animate ? "transform 160ms ease-out" : "none";
      img.style.transform = scale === 1 ? "" : `translate3d(${x}px, ${y}px, 0) scale(${scale})`;
      setZoomed(scale > 1);
    },
    [maxScale],
  );

  /** Changes the zoom while keeping the picture under `at` (in page coordinates) in place. */
  const zoomAt = useCallback(
    (at: Point, target: number, animate = false) => {
      const box = frame.current;
      if (!box) return;
      const rect = box.getBoundingClientRect();
      const fx = at.x - (rect.left + rect.width / 2);
      const fy = at.y - (rect.top + rect.height / 2);
      const { scale, x, y } = view.current;
      const next = clamp(target, 1, maxScale());
      const ratio = next / scale;
      apply({ scale: next, x: fx - (fx - x) * ratio, y: fy - (fy - y) * ratio }, animate);
    },
    [apply, maxScale],
  );

  const toggleZoom = useCallback(
    (at: Point) => {
      if (view.current.scale > 1) {
        apply({ scale: 1, x: 0, y: 0 }, true);
        return;
      }
      const img = image.current;
      // Far enough to show the picture's real detail on this screen.
      const detail = img && img.offsetWidth ? img.naturalWidth / img.offsetWidth / window.devicePixelRatio : 2;
      zoomAt(at, clamp(detail, 2, maxScale()), true);
    },
    [apply, maxScale, zoomAt],
  );

  // Wheel and keyboard. The wheel listener must be able to cancel the page's
  // own zoom, which React's passive wheel handler cannot do.
  useEffect(() => {
    const box = frame.current;
    if (!box) return;

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const delta = e.deltaMode === WheelEvent.DOM_DELTA_LINE ? e.deltaY * 16 : e.deltaY;
      // A trackpad pinch arrives as a wheel event with the control key set.
      const factor = Math.exp(-delta * (e.ctrlKey ? 0.01 : 0.0025));
      zoomAt({ x: e.clientX, y: e.clientY }, view.current.scale * factor);
    };

    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const rect = box.getBoundingClientRect();
      const centre = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
      if (e.key === "+" || e.key === "=") zoomAt(centre, view.current.scale * 1.5, true);
      else if (e.key === "-" || e.key === "_") zoomAt(centre, view.current.scale / 1.5, true);
      else if (e.key === "0") apply({ scale: 1, x: 0, y: 0 }, true);
    };

    // A rotated phone or resized window changes how far the picture may move.
    const onResize = () => apply(view.current);

    box.addEventListener("wheel", onWheel, { passive: false });
    window.addEventListener("keydown", onKey);
    window.addEventListener("resize", onResize);
    return () => {
      box.removeEventListener("wheel", onWheel);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", onResize);
    };
  }, [apply, zoomAt]);

  const attach = useCallback(
    (img: HTMLImageElement | null) => {
      image.current = img;
      check(img);
    },
    [check],
  );

  const startSingle = (id: number, at: Point, touch: boolean) => {
    gesture.current = {
      kind: view.current.scale > 1 ? "pan" : "swipe",
      id,
      start: at,
      origin: { x: view.current.x, y: view.current.y },
      touch,
      moved: false,
    };
  };

  const startPinch = () => {
    const [a, b] = [...pointers.current.values()];
    gesture.current = {
      kind: "pinch",
      distance: Math.hypot(a.x - b.x, a.y - b.y) || 1,
      scale: view.current.scale,
      middle: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
    };
  };

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const at = { x: e.clientX, y: e.clientY };
    pointers.current.set(e.pointerId, at);
    if (pointers.current.size === 2) startPinch();
    else if (pointers.current.size === 1) startSingle(e.pointerId, at, e.pointerType === "touch");
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!pointers.current.has(e.pointerId)) return;
    const at = { x: e.clientX, y: e.clientY };
    pointers.current.set(e.pointerId, at);
    const current = gesture.current;
    if (!current) return;

    if (current.kind === "pinch") {
      if (pointers.current.size < 2) return;
      const [a, b] = [...pointers.current.values()];
      const middle = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      // Two fingers moving together drag the picture along with them.
      const { scale, x, y } = view.current;
      apply({ scale, x: x + middle.x - current.middle.x, y: y + middle.y - current.middle.y });
      current.middle = middle;
      zoomAt(middle, (current.scale * Math.hypot(a.x - b.x, a.y - b.y)) / current.distance);
      return;
    }

    if (current.id !== e.pointerId) return;
    const dx = at.x - current.start.x;
    const dy = at.y - current.start.y;
    if (Math.hypot(dx, dy) > TAP_SLOP) current.moved = true;
    if (current.kind === "pan") {
      apply({ scale: view.current.scale, x: current.origin.x + dx, y: current.origin.y + dy });
    }
  };

  const finish = (e: React.PointerEvent<HTMLDivElement>, cancelled: boolean) => {
    if (!pointers.current.delete(e.pointerId)) return;
    const current = gesture.current;
    const at = { x: e.clientX, y: e.clientY };

    if (current?.kind === "pinch") {
      // Almost back to normal counts as back to normal.
      if (view.current.scale < 1.05) apply({ scale: 1, x: 0, y: 0 }, true);
      // The finger still down carries on as a drag.
      const [rest] = [...pointers.current.entries()];
      if (rest) {
        startSingle(rest[0], rest[1], true);
        if (gesture.current && gesture.current.kind !== "pinch") gesture.current.moved = true;
      } else {
        gesture.current = null;
      }
      return;
    }

    if (!current || current.id !== e.pointerId) return;
    gesture.current = null;
    if (cancelled) return;

    const dx = at.x - current.start.x;
    const dy = at.y - current.start.y;
    if (
      current.kind === "swipe" &&
      current.touch &&
      current.start.x > EDGE_GUARD &&
      Math.abs(dx) > SWIPE_DISTANCE &&
      Math.abs(dx) > Math.abs(dy) * 1.5
    ) {
      onStep(dx < 0 ? 1 : -1);
      return;
    }
    if (current.moved) return;

    // A tap. Two close together zoom in on that spot, or back out.
    const previous = lastTap.current;
    const now = performance.now();
    if (
      previous &&
      now - previous.time < DOUBLE_TAP_MS &&
      Math.hypot(at.x - previous.at.x, at.y - previous.at.y) < DOUBLE_TAP_DISTANCE
    ) {
      lastTap.current = null;
      toggleZoom(at);
    } else {
      lastTap.current = { time: now, at };
    }
  };

  return (
    <div
      ref={frame}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={(e) => finish(e, false)}
      onPointerCancel={(e) => finish(e, true)}
      data-zoomed={zoomed}
      className={`absolute inset-0 flex touch-none items-center justify-center overflow-hidden select-none ${
        zoomed ? "cursor-grab active:cursor-grabbing" : ""
      }`}
    >
      {/* A plain <img>: next/image would resize and re-encode the original. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        ref={attach}
        src={src}
        alt={alt}
        draggable={false}
        onLoad={onLoad}
        onError={onError}
        className={`max-h-full max-w-full object-contain transition-opacity duration-150 will-change-transform ${
          visible ? "opacity-100" : "opacity-0"
        }`}
      />
    </div>
  );
}
