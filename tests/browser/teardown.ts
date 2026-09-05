import { readFile, rm } from "node:fs/promises";
import { join, basename } from "node:path";
import type { FullConfig } from "@playwright/test";
export default async function teardown(config: FullConfig) {
  const { stintDataDir: data, stintDataOwner: owner } = config.metadata;
  if (typeof data !== "string" || typeof owner !== "string" || !basename(data).startsWith("stint-browser-")) throw new Error("Refusing to clean an unowned test directory");
  if (await readFile(join(data, ".stint-test-owner"), "utf8") !== owner) throw new Error("Refusing to clean an unowned test directory");
  await rm(data, { recursive: true });
}
