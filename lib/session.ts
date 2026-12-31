import "server-only";

import { io } from "next/cache";
import { cookies, headers } from "next/headers";
import { APP_COOKIE_NAME, appAccess, appLogin, type AppLogin } from "./app-login";
import {
  COOKIE_NAME,
  MAX_AGE_SECONDS,
  seal,
  unseal,
  type Credentials,
} from "./session-cookie";

export type { Credentials };

/**
 * Whether this browser may use the app at all: always, unless the app was
 * given an account of its own and this browser has not signed in to it.
 */
export async function hasAppAccess(): Promise<boolean> {
  await io();
  return appAccess((await cookies()).get(APP_COOKIE_NAME)?.value);
}

/** How the app's own sign-in is set up, read when a request comes in and not when the app is built. */
export async function getAppLogin(): Promise<AppLogin["state"]> {
  await io();
  return appLogin().state;
}

/**
 * The credentials of the current browser session, or `null` when not
 * connected. A browser that has not passed the app's own sign-in has no
 * session, whatever cookie it holds; every page reads the share through
 * here, so that one rule covers them all.
 */
export async function getSession(): Promise<Credentials | null> {
  // Everything that depends on the session talks to a live server, so none of
  // it may run while Next.js prerenders or prefetches a route.
  await io();
  const jar = await cookies();
  if (!appAccess(jar.get(APP_COOKIE_NAME)?.value)) return null;
  const value = jar.get(COOKIE_NAME)?.value;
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

/** Signs this browser out of the app, and with it out of the share. */
export async function clearAppAccess(): Promise<void> {
  const jar = await cookies();
  jar.delete(COOKIE_NAME);
  jar.delete(APP_COOKIE_NAME);
}
