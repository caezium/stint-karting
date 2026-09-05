import { defineConfig } from "@playwright/test";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";

// The controller always creates a fresh store. Workers inherit only that run's
// authenticated directory; the old STINT_E2E_DATA override is never trusted.
const worker = process.env.TEST_WORKER_INDEX !== undefined;
const data = worker ? process.env.STINT_E2E_RUN_DIR! : mkdtempSync(join(tmpdir(), "stint-browser-"));
const owner = worker ? process.env.STINT_E2E_RUN_OWNER! : randomUUID();
if (worker) {
  if (!data || !owner || readFileSync(join(data, ".stint-test-owner"), "utf8") !== owner) throw new Error("Browser test store ownership is missing");
} else {
  writeFileSync(join(data, ".stint-test-owner"), owner, { mode: 0o600 });
  process.env.STINT_E2E_RUN_DIR = data; process.env.STINT_E2E_RUN_OWNER = owner;
}
export default defineConfig({
  metadata: { stintDataDir: data, stintDataOwner: owner },
  testDir: "./tests/browser", workers: 1, timeout: 30000,
  use: {
    baseURL: "http://127.0.0.1:14440", viewport: { width: 1440, height: 1000 },
    permissions: ["microphone"], trace: "retain-on-failure",
    launchOptions: { executablePath: process.env.STINT_BROWSER_PATH, args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] },
  },
  webServer: {
    command: "node server/dist/index.js", url: "http://127.0.0.1:14440/api/health", reuseExistingServer: false,
    env: { HOST: "127.0.0.1", PORT: "14440", STINT_DATA_DIR: data },
  },
  globalTeardown: "./tests/browser/teardown.ts",
});
