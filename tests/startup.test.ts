import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { startServer } from "./server.js";

test("server uses isolated data, handles bad JSON and refuses foreign browser origins", async () => {
  const server = await startServer();
  try {
    assert.equal((await fetch(server.url + "/api/health")).status, 200);
    assert.ok(existsSync(join(server.dataDir, "stint.db")));
    const foreign = await fetch(server.url + "/api/projects", { method: "POST", headers: { origin: "https://foreign.example" } });
    assert.equal(foreign.status, 403);
    assert.equal(foreign.headers.get("access-control-allow-origin"), null);
    const rebound = await fetch(server.url + "/api/projects", { method: "POST", headers: { host: "rebound.example", origin: "http://rebound.example" } });
    assert.equal(rebound.status, 403);
    const bad = await fetch(server.url + "/api/projects", { method: "POST", headers: { "content-type": "application/json" }, body: "{" });
    assert.equal(bad.status, 400);
    assert.match((await bad.json()).error, /request body/i);
    assert.equal((await fetch(server.url + "/api/missing")).status, 404);
  } finally { await server.close(); }
});
