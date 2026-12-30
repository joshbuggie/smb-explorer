import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { TestProject } from "vitest/node";
import { SHARE } from "./fixture";

declare module "vitest" {
  export interface ProvidedContext {
    /** Where the built app is listening, like http://127.0.0.1:51234. */
    baseUrl: string;
    /** The secret the app seals session cookies with, so tests can make one. */
    sessionSecret: string;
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

let app: ChildProcess | undefined;

export async function setup(project: TestProject): Promise<void> {
  if (!(await canConnect(SHARE.host, SHARE.port))) {
    throw new Error(
      `The test share is not running on ${SHARE.host}:${SHARE.port}. Start it with: npm run test:share`,
    );
  }
  if (!existsSync(path.join(ROOT, ".next", "BUILD_ID"))) {
    throw new Error("The app has not been built. Run: npm run build");
  }

  const port = await freePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const sessionSecret = randomBytes(24).toString("hex");

  let output = "";
  let exited = false;
  app = spawn(
    process.execPath,
    [path.join(ROOT, "node_modules", "next", "dist", "bin", "next"), "start", "-p", String(port), "-H", "127.0.0.1"],
    {
      cwd: ROOT,
      env: { ...process.env, NODE_ENV: "production", SESSION_SECRET: sessionSecret },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  app.stdout?.on("data", (chunk) => (output += chunk));
  app.stderr?.on("data", (chunk) => (output += chunk));
  app.once("exit", () => (exited = true));

  const deadline = Date.now() + 45_000;
  for (;;) {
    if (exited) throw new Error(`The app stopped while starting:\n${output}`);
    try {
      if ((await fetch(baseUrl)).ok) break;
    } catch {
      // Not listening yet.
    }
    if (Date.now() > deadline) {
      await teardown();
      throw new Error(`The app did not start within 45 seconds:\n${output}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }

  project.provide("baseUrl", baseUrl);
  project.provide("sessionSecret", sessionSecret);
}

export async function teardown(): Promise<void> {
  const child = app;
  app = undefined;
  if (!child || child.exitCode !== null) return;
  await new Promise<void>((resolve) => {
    const force = setTimeout(() => child.kill("SIGKILL"), 5000);
    child.once("exit", () => {
      clearTimeout(force);
      resolve();
    });
    child.kill("SIGTERM");
  });
}
