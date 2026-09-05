import { defineConfig } from "@playwright/test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const data = process.env.STINT_E2E_DATA ??= mkdtempSync(join(tmpdir(), "stint-browser-"));
export default defineConfig({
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
