import type { NextApiRequest, NextApiResponse } from "next";
import {
  APP_COOKIE_NAME,
  APP_MAX_AGE_SECONDS,
  appLogin,
  checkAppPassword,
  issueAppToken,
} from "@/lib/app-login";
import { loginThrottle } from "@/lib/throttle";

// Signs a browser in to the app itself (not to a share), when the app has
// been given an account with APP_USERNAME and APP_PASSWORD.

export const config = {
  // A username and a password; nothing here needs more room.
  api: { bodyParser: { sizeLimit: "8kb" } },
};

export type LoginAnswer = { ok: true } | { error: string; retryAfter?: number };

/**
 * Where an attempt came from, for counting wrong ones. The address of the
 * connection cannot be made up. Behind a reverse proxy it is the proxy's for
 * everybody, so what the proxy says about the visitor is added; a visitor
 * who makes that part up only moves on to the limit that counts everyone.
 */
function sourceOf(req: NextApiRequest): string {
  const forwarded = req.headers["x-forwarded-for"];
  const claimed = (Array.isArray(forwarded) ? forwarded.join(",") : (forwarded ?? "")).slice(0, 200);
  return `${req.socket.remoteAddress ?? ""}|${claimed}`;
}

export default function handler(req: NextApiRequest, res: NextApiResponse<LoginAnswer>) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    res.status(405).json({ error: "Use POST." });
    return;
  }
  // Only a page of this app can send JSON here: a form on another site cannot.
  if (!(req.headers["content-type"] ?? "").toLowerCase().startsWith("application/json")) {
    res.status(415).json({ error: "Send JSON." });
    return;
  }

  const login = appLogin();
  if (login.state === "off") {
    res.status(404).json({ error: "This app has no sign-in." });
    return;
  }
  if (login.state === "incomplete") {
    res.status(503).json({ error: "The sign-in is not set up completely on the server." });
    return;
  }

  const throttle = loginThrottle();
  const source = sourceOf(req);
  const wait = throttle.waitFor(source);
  if (wait > 0) {
    const seconds = Math.ceil(wait / 1000);
    res.setHeader("Retry-After", seconds);
    res.status(429).json({ error: "Too many wrong attempts.", retryAfter: seconds });
    return;
  }

  const body: unknown = req.body;
  const given = typeof body === "object" && body !== null ? (body as Record<string, unknown>) : {};
  const username = typeof given.username === "string" ? given.username : "";
  const password = typeof given.password === "string" ? given.password : "";

  if (!checkAppPassword(login, username, password)) {
    throttle.failed(source);
    res.status(401).json({ error: "Wrong username or password." });
    return;
  }
  throttle.succeeded(source);

  const secure = req.headers["x-forwarded-proto"] === "https";
  res.setHeader(
    "Set-Cookie",
    // Not readable by scripts, and not sent along with requests other sites make.
    `${APP_COOKIE_NAME}=${issueAppToken(login)}; Path=/; Max-Age=${APP_MAX_AGE_SECONDS}; HttpOnly; SameSite=Lax${secure ? "; Secure" : ""}`,
  );
  res.status(200).json({ ok: true });
}
