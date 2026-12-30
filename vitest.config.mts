import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Unit tests: plain logic, no network. `npm test`.
export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL(".", import.meta.url)) } },
  test: {
    environment: "node",
    include: ["tests/unit/**/*.test.ts"],
  },
});
