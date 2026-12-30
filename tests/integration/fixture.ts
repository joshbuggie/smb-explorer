import type { Credentials } from "@/lib/session-cookie";

/**
 * The Samba test share built from dev/test-share. The account exists only
 * inside that container; see dev/test-share/README.md.
 */
export const SHARE: Credentials = {
  host: process.env.SMBX_TEST_HOST ?? "127.0.0.1",
  port: Number(process.env.SMBX_TEST_PORT ?? 4450),
  domain: "",
  username: "media",
  password: "testpass123",
};
