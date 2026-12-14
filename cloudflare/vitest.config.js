import path from "node:path";
import { fileURLToPath } from "node:url";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

const root = path.dirname(fileURLToPath(import.meta.url));
const migrations = await readD1Migrations(path.join(root, "migrations"));

export default defineConfig({
  plugins: [cloudflareTest({
    wrangler: { configPath: path.join(root, "wrangler.toml") },
    miniflare: {
      bindings: {
        TEST_MIGRATIONS: migrations,
        OMNI_WEBHOOK_TOKEN: "unit-test-webhook-secret",
        INBOX_TOKEN: "unit-test-inbox-secret",
      },
    },
  })],
  test: {
    include: ["worker.test.js"],
    testTimeout: 20_000,
    hookTimeout: 20_000,
  },
});
