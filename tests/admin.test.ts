import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, mkdir, writeFile, readdir, readFile, rm, unlink, stat } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { DatabaseSync } from "node:sqlite";
import { startServer, client } from "./server.js";
const exec = promisify(execFile);

test("imports resume with stable identities, restore missing videos and retain owner recovery", async () => {
  const server = await startServer();
  const fixture = await mkdtemp(join(tmpdir(), "stint-import-"));
  const manifest = join(fixture, "session.json");
  const env = { ...process.env, STINT_DATA_DIR: server.dataDir, STINT_URL: server.url };
  const run = (script: string, args: string[] = []) => exec(process.execPath, [script, ...args], { env });
  try {
    await writeFile(join(fixture, "run.csv"), "Time,Speed,Lap\n0,10,0\n1,20,1\n2,30,2");
    await writeFile(manifest, JSON.stringify({ projectName: "Resumable", clips: [{ name: "constructor", video: fileURLToPath(new URL("fixtures/video.mp4", import.meta.url)), telemetry: "run.csv" }] }));
    await run("scripts/import.mjs", [manifest]);
    const stateDir = join(server.dataDir, "imports");
    const statePath = join(stateDir, (await readdir(stateDir)).find((file) => file.endsWith(".json"))!);
    const state = JSON.parse(await readFile(statePath, "utf8"));
    const projectId = state.projectId;
    assert.equal((await stat(statePath)).mode & 0o777, 0o600);
    const owned = client(server.url);
    assert.equal((await owned.request(`/api/projects/${state.projectId}/owner-claim`, "POST", { ownerKey: "wrong" })).status, 403);
    assert.equal((await owned.request(`/api/projects/${state.projectId}/owner-claim`, "POST", { ownerKey: state.ownerKey })).status, 200);
    const clips = async () => (await (await owned.request(`/api/projects/${projectId}/clips`)).json()).clips;
    const before = await clips(); assert.equal(before.length, 1);
    await run("scripts/import.mjs", [manifest]);
    const again = await clips(); assert.equal(again[0].id, before[0].id); assert.equal(again[0].videoFilename, before[0].videoFilename);
    const lock = statePath + ".lock";
    await mkdir(lock); await writeFile(join(lock, "dead-owner.json"), JSON.stringify({ pid: 99999999 }));
    const attempts = await Promise.allSettled([run("scripts/import.mjs", [manifest]), run("scripts/import.mjs", [manifest])]);
    assert.ok(attempts.every((attempt) => attempt.status === "rejected" && /Import lock exists/.test(attempt.reason.message)));
    assert.deepEqual(await readdir(lock), ["dead-owner.json"]);
    await rm(lock, { recursive: true });
    await owned.request(`/api/clips/${before[0].id}/comments`, "POST", { body: "Keep this annotation" });
    await unlink(join(server.dataDir, "videos", before[0].videoFilename));
    await run("scripts/import.mjs", [manifest]);
    const repaired = await clips(); assert.equal(repaired[0].id, before[0].id); assert.equal(repaired[0].videoAvailable, true); assert.notEqual(repaired[0].videoFilename, before[0].videoFilename);
    assert.equal((await (await owned.request(`/api/clips/${before[0].id}/comments`)).json()).comments[0].body, "Keep this annotation");
    // Simulate the process dying after server commit, before saving the response.
    state.projectId = null; state.clips.constructor.id = null;
    await writeFile(statePath, JSON.stringify(state));
    await run("scripts/import.mjs", [manifest]);
    assert.equal((await clips()).length, 1);
    assert.equal((await (await owned.request("/api/projects")).json()).projects.length, 1);
    const recovered = new URL((await run("scripts/admin.mjs", ["access", state.projectId ?? JSON.parse(await readFile(statePath, "utf8")).projectId])).stdout.trim());
    assert.equal(recovered.pathname, `/restore/${before[0].projectId}`); assert.equal(new URLSearchParams(recovered.hash.slice(1)).get("key"), state.ownerKey);
    const doctor = JSON.parse((await run("scripts/admin.mjs", ["doctor"])).stdout); assert.deepEqual(doctor.missing, []); assert.deepEqual(doctor.foreignKeyViolations, []);
    const target = join(fixture, "backup");
    await run("scripts/admin.mjs", ["backup", target]);
    const backup = new DatabaseSync(join(target, "stint.db"), { readOnly: true });
    try { assert.equal(backup.prepare("SELECT COUNT(*) AS n FROM comments").get()!.n, 1); } finally { backup.close(); }
    assert.ok((await readdir(join(target, "videos"))).some((file) => file.endsWith(".mp4")));
    await assert.rejects(run("scripts/admin.mjs", ["backup", target]), /EEXIST/);
    assert.equal((await stat(join(target, "stint.db"))).size > 0, true);
  } finally { await server.close(); await rm(fixture, { recursive: true, force: true }); }
});
