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

/**
 * The account the tests give to a copy of the app they start with its own
 * sign-in switched on. It exists only for the length of a test run.
 */
export const APP_ACCOUNT = {
  username: "viewer",
  password: "only-for-the-test-run-7341",
};
