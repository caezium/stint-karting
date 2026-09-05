import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FullConfig } from "@playwright/test";
import teardown from "./browser/teardown.js";

test("browser tests ignore an existing-store override and only clean their owned directory", async () => {
  const existing = await mkdtemp(join(tmpdir(), "stint-existing-store-"));
  const saved = process.env.STINT_E2E_DATA;
  try {
    await writeFile(join(existing, "stint.db"), "valuable original data");
    process.env.STINT_E2E_DATA = existing;
    const { default: config } = await import("../playwright.config.ts");
    assert.notEqual(config.metadata!.stintDataDir, existing);
    await assert.rejects(teardown({ metadata: { ...config.metadata, stintDataDir: existing } } as FullConfig), /unowned/);
    await teardown(config as FullConfig);
    assert.equal(await readFile(join(existing, "stint.db"), "utf8"), "valuable original data");
  } finally {
    if (saved === undefined) delete process.env.STINT_E2E_DATA; else process.env.STINT_E2E_DATA = saved;
    await rm(existing, { recursive: true, force: true });
  }
});
