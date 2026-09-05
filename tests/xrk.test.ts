import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm, readdir, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { startServer, client } from "./server.js";

test("XRK probing is asynchronous, conversion is bounded and stored originals can be retried", async () => {
  const tooling = await mkdtemp(join(tmpdir(), "stint-converter-"));
  const script = join(tooling, "convert.py");
  await writeFile(join(tooling, "test-python"), '#!/bin/sh\nif [ "$1" = "-c" ]; then exec python3 -c "import time; time.sleep(1)"; fi\nexec python3 "$@"\n', { mode: 0o700 });
  await writeFile(script, "import time\ntime.sleep(5)\n");
  const server = await startServer({ STINT_XRK_PYTHON: "test-python", PATH: `${tooling}:${process.env.PATH}`, STINT_XRK_SCRIPT: script, STINT_XRK_TIMEOUT_MS: "100" });
  const owner = client(server.url);
  try {
    const checking = owner.request("/api/xrk-status");
    await delay(30);
    const start = performance.now(); assert.equal((await owner.request("/api/health")).status, 200);
    assert.ok(performance.now() - start < 750, "converter probe must not block unrelated HTTP requests");
    assert.equal((await (await checking).json()).configured, true);
    const { project } = await (await owner.request("/api/projects", "POST", { name: "Logger" })).json();
    const { clip } = await (await owner.request(`/api/projects/${project.id}/clips`, "POST", { name: "Raw logger" })).json();
    const path = `/api/clips/${clip.id}`;
    const upload = () => { const form = new FormData(); form.append("data", new Blob(["original logger bytes"]), "run.xrk"); return owner.request(path + "/data", "POST", form); };
    const failed = await upload(); assert.equal(failed.status, 422);
    const saved = await failed.json(); assert.match(saved.error, /timed out/); assert.equal(saved.clip.data.format, "aim_xrk_unconverted");
    assert.equal(await (await owner.request(path + "/data")).text(), "original logger bytes");
    assert.deepEqual(await readdir(join(server.dataDir, "uploads")), []);
    await writeFile(script, 'import sys\nopen(sys.argv[2],"w").write("Time,Speed,Lap\\n0,10,0\\n1,20,1\\n2,30,2\\n")\n');
    const retry = await owner.request(path + "/data/convert", "POST"); assert.equal(retry.status, 200, await retry.clone().text());
    const converted = await retry.json(); assert.equal(converted.laps.length, 3); assert.equal(converted.clip.data.rowCount, 3);
    assert.match(await (await owner.request(path + "/data")).text(), /Time,Speed/);
    const files = await readdir(join(server.dataDir, "telemetry")); assert.equal(files.length, 2);
    assert.equal(await readFile(join(server.dataDir, "telemetry", files.find((file) => file.endsWith(".xrk"))!), "utf8"), "original logger bytes");
    await writeFile(script, "import time\ntime.sleep(5)\n");
    assert.equal((await upload()).status, 422);
    const after = await (await owner.request(path)).json(); assert.equal(after.clip.data.filename, converted.clip.data.filename);
    assert.equal((await readdir(join(server.dataDir, "telemetry"))).length, 2);
  } finally { await server.close(); await rm(tooling, { recursive: true, force: true }); }
});
