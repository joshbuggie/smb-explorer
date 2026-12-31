import { beforeEach, describe, expect, it } from "vitest";
import {
  APP_MAX_AGE_SECONDS,
  appAccess,
  appLogin,
  checkAppPassword,
  issueAppToken,
  type AppLogin,
} from "@/lib/app-login";
import { seal, sealText, unsealText } from "@/lib/session-cookie";

function useSecret(secret: string) {
  process.env.SESSION_SECRET = secret;
  delete (globalThis as { __smbxKey?: Buffer }).__smbxKey;
}

beforeEach(() => useSecret("unit-test-secret"));

const on: AppLogin = { state: "on", username: "viewer", password: "a long test password" };
const NOW = 1_800_000_000_000;
const DAY = 24 * 60 * 60 * 1000;

describe("appLogin", () => {
  it("is off when nothing is set, which is how the app starts out", () => {
    expect(appLogin({})).toEqual({ state: "off" });
    expect(appLogin({ APP_USERNAME: "", APP_PASSWORD: "" })).toEqual({ state: "off" });
  });

  it("is on when both are set", () => {
    expect(appLogin({ APP_USERNAME: "viewer", APP_PASSWORD: "secret words" })).toEqual({
      state: "on",
      username: "viewer",
      password: "secret words",
    });
  });

  it("lets nobody in when only one of the two is set", () => {
    expect(appLogin({ APP_USERNAME: "viewer" })).toEqual({ state: "incomplete" });
    expect(appLogin({ APP_PASSWORD: "secret words" })).toEqual({ state: "incomplete" });
    expect(appLogin({ APP_USERNAME: "viewer", APP_PASSWORD: "" })).toEqual({ state: "incomplete" });
  });
});

describe("checkAppPassword", () => {
  it("accepts the right username and password", () => {
    expect(checkAppPassword(on, "viewer", "a long test password")).toBe(true);
  });

  it("refuses when either is wrong, however close", () => {
    for (const [username, password] of [
      ["viewer", "a long test passwor"],
      ["viewer", "a long test password "],
      ["viewer", "A long test password"],
      ["viewer", ""],
      ["Viewer", "a long test password"],
      ["", "a long test password"],
      ["a long test password", "viewer"],
    ]) {
      expect(checkAppPassword(on, username, password)).toBe(false);
    }
  });

  it("refuses everything when the sign-in is off or half set up", () => {
    expect(checkAppPassword({ state: "off" }, "", "")).toBe(false);
    expect(checkAppPassword({ state: "incomplete" }, "", "")).toBe(false);
  });
});

describe("appAccess", () => {
  it("lets everyone in when the app has no sign-in", () => {
    expect(appAccess(undefined, NOW, { state: "off" })).toBe(true);
    expect(appAccess("anything", NOW, { state: "off" })).toBe(true);
  });

  it("lets nobody in when the sign-in is half set up", () => {
    expect(appAccess(undefined, NOW, { state: "incomplete" })).toBe(false);
    expect(appAccess(issueAppToken(on, NOW), NOW, { state: "incomplete" })).toBe(false);
  });

  it("lets in a browser that signed in", () => {
    expect(appAccess(issueAppToken(on, NOW), NOW + DAY, on)).toBe(true);
  });

  it("refuses a browser with no cookie, or a made-up one", () => {
    expect(appAccess(undefined, NOW, on)).toBe(false);
    expect(appAccess("", NOW, on)).toBe(false);
    expect(appAccess("not-a-cookie", NOW, on)).toBe(false);
    expect(appAccess(Buffer.alloc(80, 7).toString("base64url"), NOW, on)).toBe(false);
  });

  it("refuses a cookie that was tampered with", () => {
    const token = issueAppToken(on, NOW);
    const raw = Buffer.from(token, "base64url");
    for (const at of [0, 12, 28, raw.length - 1]) {
      const changed = Buffer.from(raw);
      changed[at] ^= 1;
      expect(appAccess(changed.toString("base64url"), NOW, on)).toBe(false);
    }
  });

  it("stops working after thirty days, whatever the browser does", () => {
    const token = issueAppToken(on, NOW);
    const life = APP_MAX_AGE_SECONDS * 1000;
    expect(life).toBe(30 * DAY);
    expect(appAccess(token, NOW + life - 1000, on)).toBe(true);
    expect(appAccess(token, NOW + life, on)).toBe(false);
    expect(appAccess(token, NOW + life + DAY, on)).toBe(false);
  });

  it("signs everyone out when the password or the username changes", () => {
    const token = issueAppToken(on, NOW);
    expect(appAccess(token, NOW, { ...on, password: "another password" })).toBe(false);
    expect(appAccess(token, NOW, { ...on, username: "someone-else" })).toBe(false);
    expect(appAccess(token, NOW, on)).toBe(true);
  });

  it("signs everyone out when the app's secret changes", () => {
    const token = issueAppToken(on, NOW);
    useSecret("another-secret");
    expect(appAccess(token, NOW, on)).toBe(false);
  });

  it("does not accept a share sign-in cookie in its place", () => {
    const share = seal({ host: "nas.local", port: 445, domain: "", username: "viewer", password: "x" });
    expect(appAccess(share, NOW, on)).toBe(false);
  });

  it("does not accept the right contents sealed for another purpose", () => {
    // Even contents that would pass, if this app could be made to seal them elsewhere.
    const contents = unsealText(issueAppToken(on, NOW), "smbx-app-sign-in");
    expect(contents).not.toBeNull();
    expect(appAccess(sealText(contents!), NOW, on)).toBe(false);
    expect(appAccess(sealText(contents!, "something-else"), NOW, on)).toBe(false);
    expect(appAccess(sealText(contents!, "smbx-app-sign-in"), NOW, on)).toBe(true);
  });

  it("keeps the password out of the cookie", () => {
    const token = issueAppToken(on, NOW);
    const contents = unsealText(token, "smbx-app-sign-in")!;
    expect(contents).not.toContain(on.password);
    expect(contents).not.toContain(on.username);
  });

  it("cannot issue a cookie when there is no account", () => {
    expect(() => issueAppToken({ state: "off" })).toThrow();
    expect(() => issueAppToken({ state: "incomplete" })).toThrow();
  });
});
