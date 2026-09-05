import { rm } from "node:fs/promises";
export default async function teardown() {
  if (process.env.STINT_E2E_DATA) await rm(process.env.STINT_E2E_DATA, { recursive: true, force: true });
}
