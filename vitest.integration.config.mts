import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Integration tests: the built app and the SMB code against the Samba test
// share in dev/test-share. `npm run test:integration`.
export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL(".", import.meta.url)) } },
  test: {
    environment: "node",
    include: ["tests/integration/**/*.test.ts"],
    globalSetup: ["tests/integration/global-setup.ts"],
    // One Samba server and one app server are shared by every file.
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
