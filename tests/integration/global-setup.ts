import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import net from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { TestProject } from "vitest/node";
import { APP_ACCOUNT, SHARE } from "./fixture";

declare module "vitest" {
  export interface ProvidedContext {
    /** Where the built app is listening, like http://127.0.0.1:51234. */
    baseUrl: string;
    /** The secret the app seals session cookies with, so tests can make one. */
    sessionSecret: string;
    /** The folder the app under test keeps its previews in; empty at the start of a run. */
    thumbCacheDir: string;
    /** A second copy of the app, on a machine that (as far as it can tell) has no ffmpeg. */
    baseUrlWithoutFfmpeg: string;
    /** A copy of the app that asks for the account in `APP_ACCOUNT` before anything else. */
    baseUrlWithSignIn: string;
    /** A copy whose sign-in was given a password but no username. */
    baseUrlHalfSetUp: string;
  }
}

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

function canConnect(host: string, port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect({ host, port });
    const finish = (ok: boolean) => {
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(3000, () => finish(false));
    socket.once("connect", () => finish(true));
    socket.once("error", () => finish(false));
  });
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() => {
        if (address && typeof address === "object") resolve(address.port);
        else reject(new Error("No free port."));
      });
    });
  });
}

const apps: ChildProcess[] = [];
const folders: string[] = [];

/** Starts the built app on a free port and waits until it answers. */
async function startApp(env: Record<string, string>): Promise<string> {
  const port = await freePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  let output = "";
  let exited = false;
  const app = spawn(
    process.execPath,
    [path.join(ROOT, "node_modules", "next", "dist", "bin", "next"), "start", "-p", String(port), "-H", "127.0.0.1"],
    { cwd: ROOT, env: { ...process.env, NODE_ENV: "production", ...env }, stdio: ["ignore", "pipe", "pipe"] },
  );
  apps.push(app);
  app.stdout?.on("data", (chunk) => (output += chunk));
  app.stderr?.on("data", (chunk) => (output += chunk));
  app.once("exit", () => (exited = true));

  const deadline = Date.now() + 45_000;
  for (;;) {
    if (exited) throw new Error(`The app stopped while starting:\n${output}`);
    try {
      if ((await fetch(baseUrl)).ok) return baseUrl;
    } catch {
      // Not listening yet.
    }
    if (Date.now() > deadline) throw new Error(`The app did not start within 45 seconds:\n${output}`);
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

function temporaryFolder(): string {
  const folder = mkdtempSync(path.join(tmpdir(), "smbx-test-thumbs-"));
  folders.push(folder);
  return folder;
}

export async function setup(project: TestProject): Promise<void> {
  if (!(await canConnect(SHARE.host, SHARE.port))) {
    throw new Error(
      `The test share is not running on ${SHARE.host}:${SHARE.port}. Start it with: npm run test:share`,
    );
  }
  if (!existsSync(path.join(ROOT, ".next", "BUILD_ID"))) {
    throw new Error("The app has not been built. Run: npm run build");
  }
  const ffmpeg = process.env.FFMPEG_PATH || "ffmpeg";
  if (spawnSync(ffmpeg, ["-version"], { stdio: "ignore" }).status !== 0) {
    throw new Error(
      `ffmpeg was not found (tried "${ffmpeg}"). The app runs without it, but these tests cover the previews it makes. Install ffmpeg, or set FFMPEG_PATH.`,
    );
  }

  const sessionSecret = randomBytes(24).toString("hex");
  // A fresh folder each run, so "made" and "served from the cache" can be told apart.
  const thumbCacheDir = temporaryFolder();
  try {
    // The copies must not pick up a sign-in from whoever runs the tests.
    const plain = { SESSION_SECRET: sessionSecret, APP_USERNAME: "", APP_PASSWORD: "" };
    const [baseUrl, baseUrlWithoutFfmpeg, baseUrlWithSignIn, baseUrlHalfSetUp] = await Promise.all([
      startApp({ ...plain, THUMB_CACHE_DIR: thumbCacheDir, THUMB_CACHE_MAX_MB: "50" }),
      startApp({
        ...plain,
        THUMB_CACHE_DIR: temporaryFolder(),
        FFMPEG_PATH: path.join(thumbCacheDir, "there-is-no-ffmpeg-here"),
      }),
      startApp({
        ...plain,
        THUMB_CACHE_DIR: temporaryFolder(),
        APP_USERNAME: APP_ACCOUNT.username,
        APP_PASSWORD: APP_ACCOUNT.password,
      }),
      startApp({ ...plain, THUMB_CACHE_DIR: temporaryFolder(), APP_PASSWORD: APP_ACCOUNT.password }),
    ]);
    project.provide("baseUrl", baseUrl);
    project.provide("sessionSecret", sessionSecret);
    project.provide("thumbCacheDir", thumbCacheDir);
    project.provide("baseUrlWithoutFfmpeg", baseUrlWithoutFfmpeg);
    project.provide("baseUrlWithSignIn", baseUrlWithSignIn);
    project.provide("baseUrlHalfSetUp", baseUrlHalfSetUp);
  } catch (err) {
    await teardown();
    throw err;
  }
}

export async function teardown(): Promise<void> {
  await Promise.all(
    apps.splice(0).map(
      (child) =>
        new Promise<void>((resolve) => {
          if (child.exitCode !== null) return resolve();
          const force = setTimeout(() => child.kill("SIGKILL"), 5000);
          child.once("exit", () => {
            clearTimeout(force);
            resolve();
          });
          child.kill("SIGTERM");
        }),
    ),
  );
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
}
