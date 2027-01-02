"use client";

import { useEffect, useRef } from "react";
import Link, { useLinkStatus } from "next/link";
import { ChevronRight, LoaderCircle } from "lucide-react";
import { browseHref } from "@/lib/paths";
import { UP_A_FOLDER } from "@/lib/transitions";

function Crumb({ label }: { label: string }) {
  const { pending } = useLinkStatus();
  return (
    <span className="flex items-center gap-1.5">
      {label}
      {pending ? <LoaderCircle className="size-3.5 animate-spin" aria-hidden /> : null}
    </span>
  );
}

export function Breadcrumbs({ segments }: { segments: string[] }) {
  const scroller = useRef<HTMLOListElement>(null);

  // Deep paths overflow on a phone; keep the current folder in view.
  useEffect(() => {
    const el = scroller.current;
    if (el) el.scrollLeft = el.scrollWidth;
  }, [segments]);

  return (
    <nav aria-label="Folder path" className="mx-auto w-full max-w-5xl px-3 sm:px-6">
      <ol
        ref={scroller}
        className="scrollbar-none flex items-center gap-0.5 overflow-x-auto pb-2 text-sm whitespace-nowrap"
      >
        <li>
          {segments.length === 0 ? (
            <span className="block rounded-md px-1.5 py-1 font-medium" aria-current="page">
              Shares
            </span>
          ) : (
            <Link
              href="/browse"
              transitionTypes={UP_A_FOLDER}
              className="block rounded-md px-1.5 py-1 text-muted hover:bg-raised hover:text-text"
            >
              <Crumb label="Shares" />
            </Link>
          )}
        </li>
        {segments.map((segment, i) => {
          const last = i === segments.length - 1;
          return (
            <li key={i} className="flex items-center gap-0.5">
              <ChevronRight className="size-3.5 shrink-0 text-muted/60" aria-hidden />
              {last ? (
                <span className="block rounded-md px-1.5 py-1 font-medium" aria-current="page">
                  {segment}
                </span>
              ) : (
                <Link
                  href={browseHref(segments.slice(0, i + 1))}
                  transitionTypes={UP_A_FOLDER}
                  className="block rounded-md px-1.5 py-1 text-muted hover:bg-raised hover:text-text"
                >
                  <Crumb label={segment} />
                </Link>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
