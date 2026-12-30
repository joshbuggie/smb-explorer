import "server-only";

import { io } from "next/cache";
import { cookies, headers } from "next/headers";
import {
  COOKIE_NAME,
  MAX_AGE_SECONDS,
  seal,
  unseal,
  type Credentials,
} from "./session-cookie";

export type { Credentials };

/** The credentials of the current browser session, or `null` when not connected. */
export async function getSession(): Promise<Credentials | null> {
  // Everything that depends on the session talks to a live server, so none of
  // it may run while Next.js prerenders or prefetches a route.
  await io();
  const value = (await cookies()).get(COOKIE_NAME)?.value;
  return value ? unseal(value) : null;
}

export async function saveSession(credentials: Credentials): Promise<void> {
  const proto = (await headers()).get("x-forwarded-proto");
  (await cookies()).set(COOKIE_NAME, seal(credentials), {
    httpOnly: true,
    sameSite: "lax",
    // The app is often reached over plain HTTP on a home network, where a
    // Secure cookie would never be sent back.
    secure: proto === "https",
    path: "/",
    maxAge: MAX_AGE_SECONDS,
  });
}

export async function clearSession(): Promise<void> {
  (await cookies()).delete(COOKIE_NAME);
}
