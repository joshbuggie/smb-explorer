import { createHash } from "node:crypto";
import { Client, SmbAuthError, SmbError } from "@clinth/smb3-client";
import type { Credentials } from "./session-cookie";
import { isSafeSegment, type Segments } from "./paths";

export type Entry = {
  name: string;
  dir: boolean;
  size: number;
  /** Last modified, in milliseconds since the epoch; 0 when the server reports none. */
  mtime: number;
};

export type FailureKind =
  | "auth"
  | "not-found"
  | "denied"
  | "unreachable"
  | "not-a-folder"
  | "is-a-folder"
  | "other";

/**
 * What went wrong when the failure is "unreachable":
 * - `unknown-host`: the name does not resolve to an address
 * - `refused`: the machine answered, but nothing listens on that port
 * - `no-answer`: nothing came back at all
 * - `not-smb`: something accepted the connection but did not speak SMB
 * - `lost`: a connection that was working dropped
 */
export type UnreachableReason = "unknown-host" | "refused" | "no-answer" | "not-smb" | "lost";

/** An SMB error reduced to what the UI can act on. */
export class SmbFailure extends Error {
  readonly kind: FailureKind;
  /** Set when `kind` is "unreachable". */
  readonly reason?: UnreachableReason;

  constructor(kind: FailureKind, message: string, cause?: unknown, reason?: UnreachableReason) {
    super(message, { cause });
    this.name = "SmbFailure";
    this.kind = kind;
    this.reason = reason;
  }
}

const UNREACHABLE_MESSAGES: Record<UnreachableReason, string> = {
  "unknown-host": "No server with that name could be found.",
  refused: "The server refused the connection.",
  "no-answer": "The server did not answer.",
  "not-smb": "The server answered, but not as an SMB file server.",
  lost: "The connection to the server was lost.",
};

function unreachable(reason: UnreachableReason, cause: unknown): SmbFailure {
  return new SmbFailure("unreachable", UNREACHABLE_MESSAGES[reason], cause, reason);
}

const STATUS_LOGON_FAILURE = 0xc000006d;
const STATUS_ACCOUNT_RESTRICTION = 0xc000006e;
const STATUS_ACCOUNT_DISABLED = 0xc0000072;
const STATUS_ACCOUNT_LOCKED_OUT = 0xc0000234;
const AUTH_STATUSES = new Set([
  STATUS_LOGON_FAILURE,
  STATUS_ACCOUNT_RESTRICTION,
  STATUS_ACCOUNT_DISABLED,
  STATUS_ACCOUNT_LOCKED_OUT,
]);

const ATTRIBUTE_HIDDEN = 0x2;
/** Set on symbolic links and junctions, which can point back up the tree. */
const ATTRIBUTE_REPARSE_POINT = 0x400;

/** `connecting` says whether the error came from opening the connection or from using it. */
function toFailure(err: unknown, connecting: boolean): SmbFailure {
  if (err instanceof SmbFailure) return err;
  if (err instanceof SmbAuthError) {
    return new SmbFailure("auth", "The server rejected the username or password.", err);
  }
  if (err instanceof SmbError) {
    if (AUTH_STATUSES.has(err.status >>> 0)) {
      return new SmbFailure("auth", "The server rejected the username or password.", err);
    }
    switch (err.code) {
      case "ENOENT":
      case "ENXIO":
        return new SmbFailure("not-found", "That location does not exist on the server.", err);
      case "EACCES":
        return new SmbFailure("denied", "This account is not allowed to open that location.", err);
      case "ENOTDIR":
        return new SmbFailure("not-a-folder", "That location is a file, not a folder.", err);
      case "EISDIR":
        return new SmbFailure("is-a-folder", "That location is a folder, not a file.", err);
    }
    if (isConnectionFailure(err)) {
      // The socket opened and was then closed or went quiet. Before sign-in
      // that means the other end is not an SMB 2/3 server.
      return unreachable(connecting ? "not-smb" : "lost", err);
    }
    return new SmbFailure("other", `The server answered with ${err.statusName}.`, err);
  }
  // Anything else comes from the socket itself.
  const code = (err as NodeJS.ErrnoException | null)?.code;
  if (code === "ENOTFOUND" || code === "EAI_AGAIN") return unreachable("unknown-host", err);
  if (code === "ECONNREFUSED") return unreachable("refused", err);
  return unreachable(connecting ? "no-answer" : "lost", err);
}

/** True when the connection itself is unusable, as opposed to the server refusing one request. */
function isConnectionFailure(err: unknown): boolean {
  if (err instanceof SmbAuthError) return false;
  if (err instanceof SmbError) return err.status === 0;
  return true;
}

type PoolEntry = {
  client: Client;
  ready: Promise<Client>;
  lastUsed: number;
  /** Requests and open file streams currently relying on this connection. */
  active: number;
};

const IDLE_CLOSE_MS = 5 * 60 * 1000;

const globals = globalThis as typeof globalThis & {
  __smbxPool?: Map<string, PoolEntry>;
  __smbxSweeper?: ReturnType<typeof setInterval>;
};
const pool = (globals.__smbxPool ??= new Map<string, PoolEntry>());

if (!globals.__smbxSweeper) {
  globals.__smbxSweeper = setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of pool) {
      if (entry.active === 0 && now - entry.lastUsed > IDLE_CLOSE_MS) {
        pool.delete(key);
        entry.client.close().catch(() => undefined);
      }
    }
  }, 30_000);
  globals.__smbxSweeper.unref();
}

function poolKey(c: Credentials): string {
  return createHash("sha256")
    .update(JSON.stringify([c.host, c.port, c.domain, c.username, c.password]))
    .digest("hex");
}

function acquire(credentials: Credentials): { key: string; entry: PoolEntry; fresh: boolean } {
  const key = poolKey(credentials);
  const existing = pool.get(key);
  if (existing) return { key, entry: existing, fresh: false };

  const client = new Client({
    host: credentials.host,
    port: credentials.port,
    domain: credentials.domain,
    username: credentials.username,
    password: credentials.password,
    connectTimeout: 8_000,
    requestTimeout: 30_000,
  });
  const entry: PoolEntry = {
    client,
    ready: client.connect().then(() => client),
    lastUsed: Date.now(),
    active: 0,
  };
  pool.set(key, entry);
  entry.ready.catch(() => evict(key, entry));
  return { key, entry, fresh: true };
}

function evict(key: string, entry: PoolEntry): void {
  if (pool.get(key) === entry) pool.delete(key);
  entry.client.abort();
}

function release(entry: PoolEntry): void {
  entry.active--;
  entry.lastUsed = Date.now();
}

/**
 * Runs `task` on the pooled connection for these credentials. A connection
 * that turns out to be dead (the server dropped it while idle) is replaced
 * and the task is tried once more.
 *
 * With `hold`, the connection stays marked as in use after `task` resolves,
 * until the caller invokes the returned release function.
 */
async function withClient<T>(
  credentials: Credentials,
  task: (client: Client, hold: () => () => void) => Promise<T>,
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const { key, entry, fresh } = acquire(credentials);
    entry.active++;
    let released = false;
    const releaseOnce = () => {
      if (released) return;
      released = true;
      release(entry);
    };
    let held = false;
    const hold = () => {
      held = true;
      return releaseOnce;
    };
    let connected = false;
    try {
      const client = await entry.ready;
      connected = true;
      return await task(client, hold);
    } catch (err) {
      held = false;
      if (isConnectionFailure(err)) {
        evict(key, entry);
        if (!fresh && attempt === 0) continue;
      }
      throw toFailure(err, !connected);
    } finally {
      if (!held) releaseOnce();
    }
  }
}

function smbPath(segments: Segments): string {
  if (segments.length === 0 || !segments.every(isSafeSegment)) {
    throw new SmbFailure("not-found", "That location does not exist on the server.");
  }
  return segments.join("/");
}

/** Opens the connection, failing with an `SmbFailure` when the server or credentials are wrong. */
export async function testConnection(credentials: Credentials): Promise<void> {
  await withClient(credentials, async () => undefined);
}

/** The disk shares the server advertises, as folders. Administrative shares (`C$`) are left out. */
export async function listShares(credentials: Credentials): Promise<Entry[]> {
  return withClient(credentials, async (client) => {
    const shares = await client.listShares();
    return shares
      .filter((share) => share.type === "disk" && !share.name.endsWith("$"))
      .map((share) => ({ name: share.name, dir: true, size: 0, mtime: 0 }));
  });
}

export async function listDirectory(
  credentials: Credentials,
  segments: Segments,
): Promise<Entry[]> {
  return (await listDirectoryWithLinks(credentials, segments)).map((listed) => listed.entry);
}

/** Like `listDirectory`, and also says which entries are links to somewhere else. */
export async function listDirectoryWithLinks(
  credentials: Credentials,
  segments: Segments,
): Promise<{ entry: Entry; link: boolean }[]> {
  const path = smbPath(segments);
  return withClient(credentials, async (client) => {
    const dirents = await client.readdir(path, { withFileTypes: true });
    const listed: { entry: Entry; link: boolean }[] = [];
    for (const dirent of dirents) {
      if (dirent.name.startsWith(".")) continue;
      if (dirent.attributes & ATTRIBUTE_HIDDEN) continue;
      const dir = dirent.isDirectory();
      listed.push({
        entry: {
          name: dirent.name,
          dir,
          size: dir ? 0 : dirent.size,
          mtime: dirent.mtime.getTime(),
        },
        link: (dirent.attributes & ATTRIBUTE_REPARSE_POINT) !== 0,
      });
    }
    return listed;
  });
}

export type FileInfo = { size: number; mtime: Date };

export async function statFile(
  credentials: Credentials,
  segments: Segments,
): Promise<FileInfo> {
  const path = smbPath(segments);
  return withClient(credentials, async (client) => {
    const stat = await client.stat(path);
    if (stat.isDirectory) {
      throw new SmbFailure("is-a-folder", "That location is a folder, not a file.");
    }
    return { size: stat.size, mtime: stat.mtime };
  });
}

export type OpenFile = {
  /** Reads up to `length` bytes at `position`; fewer only at the end of the file. */
  read(position: number, length: number): Promise<Buffer>;
  close(): Promise<void>;
};

/**
 * Opens a file for positioned reads. The caller must `close()` it; until then
 * the connection is kept alive.
 */
export async function openFile(
  credentials: Credentials,
  segments: Segments,
): Promise<OpenFile> {
  const path = smbPath(segments);
  return withClient(credentials, async (client, hold) => {
    const handle = await client.openStorage(path, { read: true, directory: false });
    const release = hold();
    let closed = false;
    return {
      read: (position, length) => handle.read(position, length),
      async close() {
        if (closed) return;
        closed = true;
        try {
          await handle.close();
        } catch {
          // The connection is gone; the server has already dropped the handle.
        } finally {
          release();
        }
      },
    };
  });
}
