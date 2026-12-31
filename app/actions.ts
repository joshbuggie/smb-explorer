"use server";

import { redirect } from "next/navigation";
import { browseHref, describeAddressProblem, parseShareAddress } from "@/lib/paths";
import { clearAppAccess, clearSession, hasAppAccess, saveSession, type Credentials } from "@/lib/session";
import { listDirectory, SmbFailure, testConnection, type UnreachableReason } from "@/lib/smb";

export type ConnectState = {
  error?: string;
  values?: { address: string; username: string; domain: string };
};

function field(formData: FormData, name: string): string {
  const value = formData.get(name);
  return typeof value === "string" ? value : "";
}

export async function connect(
  _previous: ConnectState,
  formData: FormData,
): Promise<ConnectState> {
  const address = field(formData, "address").trim();
  const username = field(formData, "username").trim();
  const password = field(formData, "password");
  const domain = field(formData, "domain").trim();
  const values = { address, username, domain };

  // This is the step that makes the app's machine contact a server of the
  // visitor's choosing, so it is closed to anyone who has not signed in to
  // the app (when it has a sign-in), before anything is looked up or dialled.
  if (!(await hasAppAccess())) {
    return { error: "Sign in to SMB Explorer first. Reload the page to do that.", values };
  }

  const parsed = parseShareAddress(address);
  if (!parsed) {
    return { error: describeAddressProblem(address), values };
  }

  const credentials: Credentials = {
    host: parsed.host,
    port: parsed.port,
    domain,
    // Servers that allow guests accept the "guest" account with no password.
    username: username || "guest",
    password,
  };

  try {
    await testConnection(credentials);
    if (parsed.path.length > 0) await listDirectory(credentials, parsed.path);
  } catch (err) {
    if (!(err instanceof SmbFailure)) throw err;
    const where = parsed.path.join("/");
    const { host, port } = parsed;
    const unreachable: Record<UnreachableReason, string> = {
      "unknown-host": `No server named “${host}” could be found. Check the spelling, or use the server’s IP address.`,
      refused: `${host} refused the connection on port ${port}. Check that file sharing (SMB) is turned on there${port === 445 ? "" : " and that the port is right"}.`,
      "no-answer": `${host} did not answer on port ${port}. Check the address, that the server is on, and that the computer running SMB Explorer is on the same network.`,
      "not-smb": `${host} answered on port ${port}, but not as an SMB file server. Check the port, and that the server supports SMB 2 or 3.`,
      lost: `The connection to ${host} dropped. Try again.`,
    };
    const messages: Record<SmbFailure["kind"], string> = {
      auth: username
        ? "The server rejected that username or password."
        : "This server does not allow guest access. Enter a username and password.",
      unreachable: unreachable[err.reason ?? "no-answer"],
      "not-found": `Signed in, but “${where}” does not exist on ${parsed.host}.`,
      denied: `Signed in, but this account is not allowed to open “${where}”.`,
      "not-a-folder": `“${where}” is a file. Enter the folder that contains it.`,
      "is-a-folder": err.message,
      other: err.message,
    };
    return { error: messages[err.kind], values };
  }

  await saveSession(credentials);
  redirect(browseHref(parsed.path));
}

export async function disconnect(): Promise<void> {
  await clearSession();
  redirect("/");
}

/** Signs this browser out of the app itself, which also forgets the share it was connected to. */
export async function signOut(): Promise<void> {
  await clearAppAccess();
  redirect("/");
}
