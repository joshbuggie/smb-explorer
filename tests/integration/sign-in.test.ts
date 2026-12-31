import { describe, expect, inject, it } from "vitest";
import { APP_COOKIE_NAME } from "@/lib/app-login";
import { browseHref, fileHref, searchHref, thumbHref } from "@/lib/paths";
import { COOKIE_NAME, seal } from "@/lib/session-cookie";
import { APP_ACCOUNT, SHARE } from "./fixture";

// The app's own sign-in, against a copy of the built app that was started
// with an account (APP_USERNAME and APP_PASSWORD).

const guarded = inject("baseUrlWithSignIn");
const halfSetUp = inject("baseUrlHalfSetUp");
const open = inject("baseUrl");
process.env.SESSION_SECRET = inject("sessionSecret");

/** The cookie of a browser that is connected to the test share. */
const connected = `${COOKIE_NAME}=${seal(SHARE)}`;

const NOTES = fileHref(["Media", "notes.txt"]);
const NOTES_TEXT = "hello from the share\n";

let visitors = 0;
/**
 * Wrong attempts are counted per visitor. Each test that makes some comes
 * from an address of its own, so one test's cannot lock another out.
 */
const newVisitor = () => `203.0.113.${++visitors}`;

function signIn(
  base: string,
  account: { username: string; password: string },
  visitor = newVisitor(),
  headers: Record<string, string> = { "content-type": "application/json" },
) {
  return fetch(`${base}/api/login`, {
    method: "POST",
    headers: { ...headers, "x-forwarded-for": visitor },
    body: JSON.stringify(account),
  });
}

/** Signs in and returns the cookie a browser would now send. */
async function signedIn(): Promise<string> {
  const response = await signIn(guarded, APP_ACCOUNT);
  expect(response.status).toBe(200);
  const cookie = response.headers.getSetCookie().find((line) => line.startsWith(`${APP_COOKIE_NAME}=`));
  expect(cookie).toBeDefined();
  return cookie!.split(";")[0];
}

const get = (base: string, path: string, cookie?: string) =>
  fetch(base + path, { redirect: "manual", headers: cookie ? { cookie } : {} });

/** The hidden fields a form on a page carries, which is what a browser without scripts would post. */
function hiddenFields(html: string, containing: string): [string, string][] {
  const form = [...html.matchAll(/<form\b[\s\S]*?<\/form>/g)].map((m) => m[0]).find((f) => f.includes(containing));
  if (!form) throw new Error(`No form containing ${containing} on the page.`);
  const decode = (text: string) =>
    text.replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
  return [...form.matchAll(/<input\b[^>]*type="hidden"[^>]*>/g)].map((m) => {
    const name = /\bname="([^"]*)"/.exec(m[0])?.[1] ?? "";
    const value = /\bvalue="([^"]*)"/.exec(m[0])?.[1] ?? "";
    return [decode(name), decode(value)] as [string, string];
  });
}

function post(base: string, fields: [string, string][], cookie?: string) {
  const body = new FormData();
  for (const [name, value] of fields) body.append(name, value);
  return fetch(`${base}/`, { method: "POST", body, redirect: "manual", headers: cookie ? { cookie } : {} });
}

describe("an app with a sign-in, before signing in", () => {
  it("shows its own sign-in and not the form for connecting to a share", async () => {
    const html = await (await get(guarded, "/")).text();
    expect(html).toContain("Sign in to SMB Explorer to continue");
    expect(html).not.toContain('name="address"');
  });

  it("shows no folder, even to a browser that is connected to a share", async () => {
    const html = await (await get(guarded, browseHref(["Media"]), connected)).text();
    for (const name of ["Photos", "Videos", "notes.txt"]) expect(html).not.toContain(name);
  });

  it("serves no file, preview or search result, even to a browser that is connected to a share", async () => {
    for (const path of [
      NOTES,
      fileHref(["Media", "Videos", "clip 720p.mp4"]),
      thumbHref(["Media", "Photos", "Camera", "DSC_0001.jpg"], "v1"),
      thumbHref(["Media", "Videos", "clip 720p.mp4"], "v1"),
      searchHref(["Media"], "wedding"),
    ]) {
      const response = await get(guarded, path, connected);
      expect([path, response.status]).toEqual([path, 401]);
      expect(await response.text()).not.toContain("hello");
    }
  });

  it("does the same without any cookie", async () => {
    expect((await get(guarded, NOTES)).status).toBe(401);
  });

  it("does not take a share cookie, or a made-up one, as proof of signing in", async () => {
    for (const value of [seal(SHARE), "made-up", ""]) {
      const response = await get(guarded, NOTES, `${connected}; ${APP_COOKIE_NAME}=${value}`);
      expect(response.status).toBe(401);
    }
  });
});

describe("signing in to the app", () => {
  it("refuses a wrong password or username, and hands out no cookie", async () => {
    for (const account of [
      { ...APP_ACCOUNT, password: "not the password" },
      { ...APP_ACCOUNT, username: "someone-else" },
      { username: "", password: "" },
    ]) {
      const response = await signIn(guarded, account);
      expect(response.status).toBe(401);
      expect(response.headers.getSetCookie()).toEqual([]);
      expect(await response.json()).toEqual({ error: "Wrong username or password." });
    }
  });

  it("refuses input that is not a username and a password", async () => {
    const visitor = newVisitor();
    for (const body of ["null", "[]", '"text"', '{"username":["viewer"],"password":{"a":1}}']) {
      const response = await fetch(`${guarded}/api/login`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-forwarded-for": visitor },
        body,
      });
      expect([body, response.status]).toEqual([body, 401]);
    }
  });

  it("gives a browser with the right ones a cookie that scripts cannot read", async () => {
    const response = await signIn(guarded, APP_ACCOUNT);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const [cookie] = response.headers.getSetCookie();
    expect(cookie).toMatch(new RegExp(`^${APP_COOKIE_NAME}=[\\w-]+; Path=/; Max-Age=2592000; HttpOnly; SameSite=Lax$`));
    expect(cookie).not.toContain(APP_ACCOUNT.password);
  });

  it("marks the cookie for HTTPS only when the app is reached over HTTPS", async () => {
    const response = await signIn(guarded, APP_ACCOUNT, newVisitor(), {
      "content-type": "application/json",
      "x-forwarded-proto": "https",
    });
    expect(response.headers.getSetCookie()[0]).toMatch(/; Secure$/);
  });

  it("then shows the form for connecting to a share, with a way to sign out", async () => {
    const html = await (await get(guarded, "/", await signedIn())).text();
    expect(html).toContain('name="address"');
    expect(html).toContain("Sign out");
    expect(html).not.toContain("Sign in to SMB Explorer to continue");
  });

  it("then serves the share to a browser that is also connected to one", async () => {
    const cookies = `${await signedIn()}; ${connected}`;
    const file = await get(guarded, NOTES, cookies);
    expect(file.status).toBe(200);
    expect(await file.text()).toBe(NOTES_TEXT);
    expect((await get(guarded, thumbHref(["Media", "Photos", "Camera", "DSC_0001.jpg"], "v1"), cookies)).status).toBe(200);
    expect(await (await get(guarded, browseHref(["Media"]), cookies)).text()).toContain("notes.txt");
  });

  it("but signing in to the app is not being connected to a share", async () => {
    expect((await get(guarded, NOTES, await signedIn())).status).toBe(401);
  });

  it("only takes JSON sent with POST, which a form on another site cannot send", async () => {
    expect((await fetch(`${guarded}/api/login`)).status).toBe(405);
    const form = await fetch(`${guarded}/api/login`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", "x-forwarded-for": newVisitor() },
      body: new URLSearchParams(APP_ACCOUNT).toString(),
    });
    expect(form.status).toBe(415);
    expect(form.headers.getSetCookie()).toEqual([]);
  });
});

describe("guessing at the password", () => {
  it("makes a visitor wait after five wrong attempts, even with the right password", async () => {
    const visitor = newVisitor();
    const wrong = { ...APP_ACCOUNT, password: "guess" };
    for (let attempt = 1; attempt <= 5; attempt++) {
      expect((await signIn(guarded, wrong, visitor)).status).toBe(401);
    }

    const sixth = await signIn(guarded, wrong, visitor);
    expect(sixth.status).toBe(429);
    expect(Number(sixth.headers.get("retry-after"))).toBeGreaterThan(25);
    expect(Number(sixth.headers.get("retry-after"))).toBeLessThanOrEqual(30);
    expect(await sixth.json()).toMatchObject({ error: "Too many wrong attempts." });

    const right = await signIn(guarded, APP_ACCOUNT, visitor);
    expect(right.status).toBe(429);
    expect(right.headers.getSetCookie()).toEqual([]);
  });

  it("does not make other visitors wait meanwhile", async () => {
    expect((await signIn(guarded, APP_ACCOUNT)).status).toBe(200);
  });
});

describe("the step that connects to a share", () => {
  const address = `${SHARE.host}:${SHARE.port}/Media`;
  const fill = (hidden: [string, string][]): [string, string][] => [
    ...hidden,
    ["address", address],
    ["username", SHARE.username],
    ["password", SHARE.password],
    ["domain", ""],
  ];

  it("connects for a browser that signed in to the app", async () => {
    const cookie = await signedIn();
    const page = await (await get(guarded, "/", cookie)).text();
    const response = await post(guarded, fill(hiddenFields(page, 'name="address"')), cookie);
    // This is what the next test must not see.
    expect(response.headers.getSetCookie().some((line) => line.startsWith(`${COOKIE_NAME}=`))).toBe(true);
    expect(response.headers.get("location")).toBe(browseHref(["Media"]));
  });

  it("refuses the very same request without the app's cookie", async () => {
    const page = await (await get(guarded, "/", await signedIn())).text();
    const fields = fill(hiddenFields(page, 'name="address"'));
    for (const cookie of [undefined, connected, `${APP_COOKIE_NAME}=made-up`]) {
      const response = await post(guarded, fields, cookie);
      expect(response.headers.getSetCookie().some((line) => line.startsWith(`${COOKIE_NAME}=`))).toBe(false);
      expect(response.headers.get("location")).toBeNull();
    }
  });
});

describe("signing out of the app", () => {
  it("removes both the app's cookie and the share's", async () => {
    const cookie = await signedIn();
    const page = await (await get(guarded, "/", cookie)).text();
    const response = await post(guarded, hiddenFields(page, "Sign out"), `${cookie}; ${connected}`);
    const cleared = response.headers.getSetCookie().filter((line) => /=;|Max-Age=0|Expires=Thu, 01 Jan 1970/.test(line));
    expect(cleared.some((line) => line.startsWith(`${APP_COOKIE_NAME}=`))).toBe(true);
    expect(cleared.some((line) => line.startsWith(`${COOKIE_NAME}=`))).toBe(true);
  });
});

describe("an app whose sign-in is only half set up", () => {
  it("lets nobody in and says what is wrong", async () => {
    const html = await (await get(halfSetUp, "/")).text();
    expect(html).toContain("only half set up");
    expect(html).not.toContain('name="address"');
    expect((await signIn(halfSetUp, APP_ACCOUNT)).status).toBe(503);
    expect((await signIn(halfSetUp, { username: "", password: APP_ACCOUNT.password })).status).toBe(503);
    expect((await get(halfSetUp, NOTES, connected)).status).toBe(401);
  });
});

describe("an app without a sign-in", () => {
  it("has nothing to sign in to, and works as before", async () => {
    expect((await signIn(open, APP_ACCOUNT)).status).toBe(404);
    expect(await (await get(open, "/")).text()).toContain('name="address"');
    expect((await get(open, NOTES, connected)).status).toBe(200);
  });
});
