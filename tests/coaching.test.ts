import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { client, startServer } from "./server.js";
import { decodeWorkspace, decodeSession } from "../shared/src/coaching-decode.js";

const csv = (rpm: number) => "Time,Speed [km/h],RPM,Lap\n" + Array.from({ length: 61 }, (_, i) => `${i},60,${rpm},${Math.floor(i / 20)}`).join("\n");
test("coaching sessions preserve independent data and notes through card removal and excerpt retention", async () => {
  const server = await startServer({ STINT_XRK_PYTHON: "/missing-python", STINT_OPENAI_API_KEY: "" });
  const card = await mkdtemp(join(tmpdir(), "stint-card-"));
  try {
    const owner = client(server.url), stranger = client(server.url);
    const { project } = await (await owner.request("/api/projects", "POST", { name: "Coaching integration" })).json();
    const base = `/api/projects/${project.id}/sessions`;
    const importData = async (name: string, driver: string, rpm: number) => {
      const data = new FormData(); data.append("name", name); data.append("driverName", driver); data.append("track", "Test circuit"); data.append("data", new Blob([csv(rpm)]), `${name}.csv`);
      const response = await owner.request(`${base}/import`, "POST", data); assert.equal(response.status, 201, await response.clone().text()); return decodeSession((await response.json()).session);
    };
    const a = await importData("Run A", "Driver A", 9000), b = await importData("Run B", "Driver B", 12000);
    assert.notEqual(a.driverId, b.driverId);
    const one = `${base}/${a.id}`, two = `${base}/${b.id}`;
    const aw = decodeWorkspace(await (await owner.request(one)).json()), bw = decodeWorkspace(await (await owner.request(two)).json());
    assert(aw.laps.some((lap) => lap.isBest)); assert.equal(aw.laps.find((lap) => lap.isBest)?.lapTime, 20);
    assert.match(await (await owner.request(`${one}/data`)).text(), /9000/);
    assert.match(await (await owner.request(`${two}/data`)).text(), /12000/);
    assert.equal((await stranger.request(one)).status, 403);
    const context = { dataTime: 25, lapId: aw.laps[1]!.id, reference: { sessionId: b.id, lapId: bw.laps[1]!.id } };
    for (const kind of ["note", "setup", "reflection"]) {
      const response = await owner.request(`${one}/entries`, "POST", { kind, body: `${kind} survives`, context: kind === "note" ? context : null, effectiveAt: kind === "setup" ? "2026-11-18T12:00:00Z" : null });
      assert.equal(response.status, 201, await response.clone().text());
    }
    assert.equal((await owner.request(`${one}/entries`, "POST", { kind: "note", body: "Wrong lap", context: { ...context, lapId: bw.laps[1]!.id } })).status, 400);

    const source = join(card, "onboard.mp4");
    execFileSync("ffmpeg", ["-nostdin", "-v", "error", "-f", "lavfi", "-i", "testsrc2=size=160x90:rate=24", "-f", "lavfi", "-i", "sine=frequency=440", "-t", "8", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", source]);
    const originalBytes = await readFile(source);
    const linked = await owner.request(`${one}/recordings/link`, "POST", { path: source }); assert.equal(linked.status, 200, await linked.clone().text());
    const recording = (await linked.json()).recordings[0];
    assert.equal((await readdir(join(server.dataDir, "videos"))).length, 0, "Linking must not copy footage");
    const mediaUrl = `${server.url}${one}/recordings/${recording.id}/video`;
    const media = await fetch(mediaUrl, { headers: { cookie: owner.cookie, Range: "bytes=0-19" } });
    assert.equal(media.status, 206); assert.deepEqual(Buffer.from(await media.arrayBuffer()), originalBytes.subarray(0, 20));
    await owner.request(`${one}/recordings/${recording.id}/sync`, "PATCH", { offset: 1 });
    const kept = await owner.request(`${one}/recordings/${recording.id}/keep`, "POST", { name: "Two corners", ranges: [{ start: 2, duration: 1 }, { start: 5, duration: 1 }] });
    assert.equal(kept.status, 201, await kept.clone().text());
    const items = (await kept.json()).recordings;
    const excerpt = items.find((item: { source: { kind: string } }) => item.source.kind === "excerpt"); assert(excerpt);
    assert.equal(excerpt.source.segments[0].dataStart, 1); assert.equal(excerpt.source.segments[1].dataStart, 4);
    assert(Math.abs(excerpt.duration - 2) < 0.01, `Unexpected excerpt duration ${excerpt.duration}`);
    const retained = join(card, "retained-test.mp4");
    await writeFile(retained, Buffer.from(await (await owner.request(`${one}/recordings/${excerpt.id}/video`)).arrayBuffer()));
    const startTime = Number(execFileSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=start_time", "-of", "default=nw=1:nk=1", retained], { encoding: "utf8" }));
    assert.equal(startTime, 0, "The first displayed frame must not shift because of B-frame or audio encoder padding");
    const frame = (path: string, time: number) => execFileSync("ffmpeg", ["-nostdin", "-v", "error", "-ss", String(time), "-i", path, "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], { maxBuffer: 1024 * 1024 });
    for (const segment of excerpt.source.segments) {
      const expected = frame(source, segment.sourceStart), actual = frame(retained, segment.outputStart);
      assert.equal(actual.length, expected.length);
      const meanError = actual.reduce((total: number, value: number, index: number) => total + Math.abs(value - expected[index]!), 0) / actual.length;
      assert(meanError < 5, `Retained frame is not the selected source frame (mean RGB error ${meanError})`);
    }
    const anchored = await owner.request(`${one}/entries`, "POST", { kind: "note", body: "Original frame survives resync", context: { dataTime: 3, lapId: aw.laps[0]!.id, reference: null, video: { recordingId: recording.id, sourceTime: 4 } }, effectiveAt: null });
    assert.equal(anchored.status, 201);
    await owner.request(`${one}/recordings/${recording.id}/sync`, "PATCH", { offset: 2 });
    const preserved = decodeWorkspace(await (await owner.request(one)).json()).entries.find((entry) => entry.body === "Original frame survives resync");
    assert.equal(preserved?.context?.video?.sourceTime, 4); assert.equal(preserved?.context?.dataTime, 3);
    assert.deepEqual(await readFile(source), originalBytes, "Extraction must not modify the source");
    const moved = join(card, "moved.mp4"); await rename(source, moved);
    const missing = decodeWorkspace(await (await owner.request(one)).json());
    assert.equal(missing.recordings.find((item) => item.id === recording.id)?.available, false);
    assert.equal(missing.recordings.find((item) => item.id === excerpt.id)?.available, true);
    assert.equal(missing.entries.length, 4); assert.equal((await owner.request(`${one}/data`)).status, 200);
    assert.equal((await owner.request(`${one}/recordings/${recording.id}/video`)).status, 404);
    assert.equal((await owner.request(`${one}/recordings/${excerpt.id}/video`)).status, 200);
    assert.equal((await owner.request(`${one}/recordings/${recording.id}/relink`, "POST", { path: moved })).status, 200);
    const wrong = join(card, "wrong.mp4"); await writeFile(wrong, "different content");
    assert.equal((await owner.request(`${one}/recordings/${recording.id}/relink`, "POST", { path: wrong })).status, 409);

    const voice = join(card, "debrief.webm"); execFileSync("ffmpeg", ["-nostdin", "-v", "error", "-f", "lavfi", "-i", "sine=frequency=440:duration=1", "-c:a", "libopus", voice]);
    const audio = new FormData(); audio.append("audio", new Blob([await readFile(voice)]), "debrief.webm"); audio.append("duration", "1");
    audio.append("contexts", JSON.stringify([{ elapsed: 0, sessionId: a.id, context, playing: false }, { elapsed: 0.5, sessionId: b.id, context: { dataTime: 25, lapId: bw.laps[1]!.id, reference: null }, playing: true }]));
    const recorded = await owner.request(`${one}/debriefs`, "POST", audio); assert.equal(recorded.status, 201, await recorded.clone().text());
    const { id: debriefId } = await recorded.json();
    const timeline = await (await owner.request(`${one}/debriefs/${debriefId}/context`)).json(); assert.equal(timeline.contexts[1].sessionId, b.id);
    assert.equal((await owner.request(`${one}/debriefs/${debriefId}/drafts`, "POST", { consent: false })).status, 400);
    assert.equal((await owner.request(`${one}/debriefs/${debriefId}/drafts`, "POST", { consent: true })).status, 503);
    assert.equal((await stranger.request(`${one}/debriefs/${debriefId}/audio`)).status, 403);
    // Seed a clearly synthetic model result; exercise the REAL approval and
    // persistence routes without sending test recordings to a cloud service.
    const fixtureDb = new DatabaseSync(join(server.dataDir, "stint.db"));
    fixtureDb.prepare("INSERT INTO debrief_drafts (id,debrief_id,kind,body,segments_json,contexts_json) VALUES (?,?,?,?,?,?)")
      .run("fixture-draft", debriefId, "note", "Synthetic draft", JSON.stringify([{ id: 0, start: 0, end: 1, text: "Synthetic source transcript" }]), "[]");
    fixtureDb.close();
    const acceptance = { kind: "reflection", body: "Edited before accepting", sessionId: a.id, context: null };
    const accepted = await owner.request(`${one}/debriefs/${debriefId}/drafts/fixture-draft/accept`, "POST", acceptance);
    assert.equal(accepted.status, 201, await accepted.clone().text());
    const acceptedId = (await accepted.json()).entryId;
    assert.equal((await (await owner.request(`${one}/debriefs/${debriefId}/drafts/fixture-draft/accept`, "POST", acceptance)).json()).entryId, acceptedId);
    const acceptedEntry = decodeWorkspace(await (await owner.request(one)).json()).entries.find((entry) => entry.id === acceptedId);
    assert.equal(acceptedEntry?.body, "Edited before accepting"); assert.equal(acceptedEntry?.source?.debriefId, debriefId);

    const raw = new FormData(); raw.append("name", "Raw logger file"); raw.append("data", new Blob(["synthetic xrz fixture"]), "a_0001.xrz");
    const rawImport = await owner.request(`${base}/import`, "POST", raw); assert.equal(rawImport.status, 201);
    const rawSession = decodeSession((await rawImport.json()).session); assert.equal(rawSession.data.kind, "unconverted");
    assert.equal(await (await owner.request(`${base}/${rawSession.id}/original`)).text(), "synthetic xrz fixture");

    const doctor = JSON.parse(execFileSync(process.execPath, ["scripts/admin.mjs", "doctor"], { env: { ...process.env, STINT_DATA_DIR: server.dataDir }, encoding: "utf8" }));
    assert.deepEqual(doctor.unreferenced, [], "Doctor must recognize coaching files as durable references");
    assert.deepEqual(doctor.missing, []); assert.equal(doctor.counts.session_debriefs, 1);

    assert.equal((await owner.request(two, "DELETE")).status, 200);
    assert.equal(decodeWorkspace(await (await owner.request(one)).json()).entries.length, 5, "A deleted reference must not erase the originating notes");
    assert.equal((await owner.request(`/api/projects/${project.id}`, "DELETE")).status, 200);
    for (const directory of ["videos", "audio", "telemetry", "uploads"]) assert.equal((await readdir(join(server.dataDir, directory))).length, 0, `Owned ${directory} files must be collected`);
    assert.equal((await stat(moved)).size, originalBytes.length, "Deleting Stint data must never delete external footage");
  } finally { await server.close(); await rm(card, { recursive: true, force: true }); }
});
