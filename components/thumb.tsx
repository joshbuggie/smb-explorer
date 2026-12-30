"use client";

import { useCallback, useMemo, useState } from "react";
import { previewSources } from "@/lib/preview";
import type { Entry } from "@/lib/smb";

/**
 * A small picture of a file: the preview stored inside a photo, or the photo
 * itself when it is small. Until one loads, and when there is none, it shows
 * `children` (the file-type icon).
 */
export function Thumb({
  folder,
  entry,
  className = "",
  children,
}: {
  folder: string[];
  entry: Entry;
  className?: string;
  children: React.ReactNode;
}) {
  const sources = useMemo(() => previewSources(folder, entry), [folder, entry]);
  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const src = sources[attempt];

  const next = useCallback(() => {
    setLoaded(false);
    setAttempt((current) => current + 1);
  }, []);

  // An image can finish, or fail, before React attaches its handlers.
  const check = useCallback(
    (img: HTMLImageElement | null) => {
      if (!img?.complete) return;
      if (img.naturalWidth > 0) setLoaded(true);
      else next();
    },
    [next],
  );

  return (
    <span className={`relative flex items-center justify-center overflow-hidden ${className}`}>
      {loaded ? null : children}
      {src ? (
        // A plain <img>: next/image would resize and re-encode the picture.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          key={src}
          ref={check}
          src={src}
          alt=""
          loading="lazy"
          decoding="async"
          draggable={false}
          onLoad={() => setLoaded(true)}
          onError={next}
          className={`absolute inset-0 size-full object-cover ${loaded ? "" : "opacity-0"}`}
        />
      ) : null}
    </span>
  );
}
