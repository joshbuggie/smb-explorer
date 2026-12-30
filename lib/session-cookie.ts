import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

export type Credentials = {
  host: string;
  port: number;
  domain: string;
  username: string;
  password: string;
};

export const COOKIE_NAME = "smbx_session";
export const MAX_AGE_SECONDS = 60 * 60 * 24 * 7;

const globals = globalThis as typeof globalThis & { __smbxKey?: Buffer };

/**
 * The key that seals the session cookie. `SESSION_SECRET` wins when set;
 * otherwise a random key is generated once and kept in `.data/` so sessions
 * survive a restart.
 */
function sessionKey(): Buffer {
  if (globals.__smbxKey) return globals.__smbxKey;

  const fromEnv = process.env.SESSION_SECRET;
  if (fromEnv) {
    globals.__smbxKey = createHash("sha256").update(fromEnv).digest();
    return globals.__smbxKey;
  }

  const file = path.join(process.cwd(), ".data", "session-secret");
  try {
    const stored = Buffer.from(readFileSync(file, "utf8").trim(), "base64");
    if (stored.length === 32) {
      globals.__smbxKey = stored;
      return stored;
    }
  } catch {
    // No stored key yet.
  }

  const key = randomBytes(32);
  try {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, key.toString("base64"), { mode: 0o600 });
  } catch {
    // Read-only filesystem: the key lives for this process only.
  }
  globals.__smbxKey = key;
  return key;
}

export function seal(credentials: Credentials): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", sessionKey(), iv);
  const body = Buffer.concat([
    cipher.update(JSON.stringify(credentials), "utf8"),
    cipher.final(),
  ]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64url");
}

/** The credentials sealed in a session cookie, or `null` when it is missing, forged or stale. */
export function unseal(value: string): Credentials | null {
  try {
    const raw = Buffer.from(value, "base64url");
    if (raw.length < 29) return null;
    const decipher = createDecipheriv(
      "aes-256-gcm",
      sessionKey(),
      raw.subarray(0, 12),
    );
    decipher.setAuthTag(raw.subarray(12, 28));
    const json = Buffer.concat([
      decipher.update(raw.subarray(28)),
      decipher.final(),
    ]).toString("utf8");
    const data = JSON.parse(json) as Credentials;
    if (typeof data.host !== "string" || typeof data.username !== "string") {
      return null;
    }
    return data;
  } catch {
    return null;
  }
}
