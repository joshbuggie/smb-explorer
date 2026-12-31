import { beforeEach, describe, expect, it } from "vitest";
import { keyedHash, seal, sealText, unseal, unsealText, type Credentials } from "@/lib/session-cookie";

const credentials: Credentials = {
  host: "nas.local",
  port: 445,
  domain: "",
  username: "someone",
  password: "correct horse battery staple",
};

function useSecret(secret: string) {
  process.env.SESSION_SECRET = secret;
  // The key is worked out once and kept; forget it so the new secret applies.
  delete (globalThis as { __smbxKey?: Buffer }).__smbxKey;
}

beforeEach(() => useSecret("unit-test-secret"));

describe("session cookie", () => {
  it("returns what was sealed", () => {
    expect(unseal(seal(credentials))).toEqual(credentials);
  });

  it("does not show the password", () => {
    const sealed = seal(credentials);
    expect(sealed).not.toContain(credentials.password);
    expect(Buffer.from(sealed, "base64url").includes(credentials.password)).toBe(false);
  });

  it("seals the same credentials differently each time", () => {
    expect(seal(credentials)).not.toBe(seal(credentials));
  });

  it("rejects a cookie that was altered", () => {
    const raw = Buffer.from(seal(credentials), "base64url");
    for (const at of [0, 15, raw.length - 1]) {
      const altered = Buffer.from(raw);
      altered[at] ^= 1;
      expect(unseal(altered.toString("base64url"))).toBeNull();
    }
  });

  it("rejects a cookie sealed with another secret", () => {
    const sealed = seal(credentials);
    useSecret("a-different-secret");
    expect(unseal(sealed)).toBeNull();
  });

  it.each(["", "x", "not a cookie", "A".repeat(80)])("rejects %j", (value) => {
    expect(unseal(value)).toBeNull();
  });

  it("rejects sealed data that is not a set of credentials", () => {
    expect(unseal(seal({} as Credentials))).toBeNull();
  });
});

describe("sealed text", () => {
  it("opens only for the purpose it was sealed for", () => {
    const sealed = sealText("hello", "one");
    expect(unsealText(sealed, "one")).toBe("hello");
    expect(unsealText(sealed, "two")).toBeNull();
    expect(unsealText(sealed)).toBeNull();
    expect(unsealText(sealText("hello"), "one")).toBeNull();
  });

  it("still opens session cookies sealed before purposes existed", () => {
    // Session cookies carry no purpose, so the ones browsers already hold keep working.
    expect(unsealText(seal(credentials))).toBe(JSON.stringify(credentials));
  });

  it("is different every time, and never throws on rubbish", () => {
    expect(sealText("hello", "one")).not.toBe(sealText("hello", "one"));
    for (const value of ["", "x", "!!!", "a".repeat(500)]) expect(unsealText(value, "one")).toBeNull();
  });
});

describe("keyedHash", () => {
  it("is steady for one secret and different for another", () => {
    const first = keyedHash("some text");
    expect(keyedHash("some text")).toBe(first);
    expect(keyedHash("some texu")).not.toBe(first);
    useSecret("another-secret");
    expect(keyedHash("some text")).not.toBe(first);
  });
});
