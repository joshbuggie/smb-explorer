import { createHash, timingSafeEqual } from "node:crypto";
import { keyedHash, sealText, unsealText } from "./session-cookie";

/**
 * The app's own sign-in: one account, set where the app runs with
 * `APP_USERNAME` and `APP_PASSWORD`. It is separate from, and comes before,
 * signing in to a share. With neither variable set there is no sign-in and
 * anyone who can reach the app can use it.
 */

export const APP_COOKIE_NAME = "smbx_app";

/** How long a browser stays signed in to the app. */
export const APP_MAX_AGE_SECONDS = 60 * 60 * 24 * 30;

const PURPOSE = "smbx-app-sign-in";

export type AppLogin =
  | { state: "off" }
  | { state: "on"; username: string; password: string }
  /** Only one of the two was set. Nobody is let in until that is put right. */
  | { state: "incomplete" };

type Env = Record<string, string | undefined>;

export function appLogin(env: Env = process.env): AppLogin {
  const username = env.APP_USERNAME ?? "";
  const password = env.APP_PASSWORD ?? "";
  if (!username && !password) return { state: "off" };
  if (!username || !password) return { state: "incomplete" };
  return { state: "on", username, password };
}

/** Compares in the same time whether or not, and wherever, the two differ. */
function same(a: string, b: string): boolean {
  const digest = (text: string) => createHash("sha256").update(text, "utf8").digest();
  return timingSafeEqual(digest(a), digest(b));
}

export function checkAppPassword(login: AppLogin, username: string, password: string): boolean {
  if (login.state !== "on") return false;
  // Both are always compared, so the time taken says nothing about which was wrong.
  const user = same(username, login.username);
  const pass = same(password, login.password);
  return user && pass;
}

/** Changes when the account does, which signs everyone out. */
function fingerprint(login: { username: string; password: string }): string {
  return keyedHash(`${PURPOSE}\0${login.username}\0${login.password}`);
}

type Token = { exp: number; fp: string };

/** The value of the cookie a browser gets after signing in. */
export function issueAppToken(login: AppLogin, now = Date.now()): string {
  if (login.state !== "on") throw new Error("The app sign-in is not set up.");
  const token: Token = { exp: now + APP_MAX_AGE_SECONDS * 1000, fp: fingerprint(login) };
  return sealText(JSON.stringify(token), PURPOSE);
}

/**
 * Whether a request carrying this cookie may use the app. Always yes when
 * the app has no sign-in.
 */
export function appAccess(cookie: string | undefined, now = Date.now(), login = appLogin()): boolean {
  if (login.state === "off") return true;
  if (login.state !== "on" || !cookie) return false;
  const json = unsealText(cookie, PURPOSE);
  if (json === null) return false;
  try {
    const token = JSON.parse(json) as Partial<Token>;
    if (typeof token.exp !== "number" || typeof token.fp !== "string") return false;
    // The date is checked here and not left to the browser, which only
    // promises to forget the cookie.
    return token.exp > now && same(token.fp, fingerprint(login));
  } catch {
    return false;
  }
}
