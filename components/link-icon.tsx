"use client";

import { useLinkStatus } from "next/link";
import { LoaderCircle } from "lucide-react";

/**
 * For inside a `<Link>`: shows its icon, and a spinner in its place while the
 * link's page is being read. A folder stays on screen until the next one is
 * ready, so the link that was tapped is what has to show the wait.
 */
export function LinkIcon({ className, children }: { className: string; children?: React.ReactNode }) {
  const { pending } = useLinkStatus();
  return pending ? (
    <LoaderCircle className={`${className} animate-spin`} aria-label="Opening" />
  ) : (
    children
  );
}
