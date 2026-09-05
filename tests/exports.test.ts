import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { framesAt, frameTime, timecode, markersXml, xmlText, csvCell } from "../server/src/exports.js";
import { startServer, client } from "./server.js";

test("marker timebases and text remain valid through frame rounding and XML escaping", () => {
  const rate = { numerator: 30000, denominator: 1001 };
  assert.equal(framesAt(1001, rate), 30000);
  assert.equal(frameTime(1, rate), "1001/30000s");
  assert.equal(timecode(30000, rate), "00:16:40:00");
  assert.equal(csvCell(" =SUM(1,2)"), '"\' =SUM(1,2)"');
  assert.equal(xmlText("a\u0001\ud800&🛞\n"), "a&amp;🛞&#10;");
  const xml = `<root>${markersXml([{ t: 1, name: "&".repeat(199), body: '"🛞<&\u0001', kind: "Comment" }], rate, 300)}</root>`;
  execFileSync("python3", ["-c", "import sys,xml.etree.ElementTree as E; E.fromstring(sys.stdin.read())"], { input: xml });
  assert.equal(markersXml([{ t: 10, name: "late", body: "", kind: "Lap" }], { numerator: 24, denominator: 1 }, 240), "");
});
test("exports use the uploaded video's actual frame rate and include voice transcripts", async () => {
  const server = await startServer(); const owner = client(server.url);
  try {
    const { project } = await (await owner.request("/api/projects", "POST", { name: "Export" })).json();
    const { clip } = await (await owner.request(`/api/projects/${project.id}/clips`, "POST", { name: "A & B" })).json();
    const path = `/api/clips/${clip.id}`;
    assert.equal((await owner.request(path + "/markers.fcpxml")).status, 422);
    const video = new FormData(); video.append("video", new Blob([readFileSync(new URL("fixtures/video.mp4", import.meta.url))]), "test.mp4");
    assert.equal((await owner.request(path + "/video", "POST", video)).status, 200);
    await owner.request(path + "/comments", "POST", { t: 1, body: "&".repeat(199) + "🛞<" });
    await owner.request(path + "/comments", "POST", { t: 100, body: "Outside the footage" });
    const xmlResponse = await owner.request(path + "/markers.fcpxml");
    assert.equal(xmlResponse.status, 200);
    const xml = await xmlResponse.text();
    assert.match(xml, /frameDuration="1\/24s"/);
    assert.match(xml, /start="24\/24s" duration="1\/24s"/);
    assert.doesNotMatch(xml, /Outside the footage/);
    execFileSync("python3", ["-c", "import sys,xml.etree.ElementTree as E; r=E.fromstring(sys.stdin.read()); assert len(r.findall('.//marker'))==1; assert r.find('.//media-rep') is not None"], { input: xml });
    const csv = await (await owner.request(path + "/markers.csv")).text();
    assert.match(csv, /00:00:01:00,00:00:01:01,00:00:00:01/);
    const voice = new FormData(); voice.append("comment", JSON.stringify({ t: 2, body: "" })); voice.append("audio", new Blob(["voice"]), "note.webm"); voice.append("durationSeconds", "1"); voice.append("peaks", "[0.5]"); voice.append("transcript", "Brake later");
    const saved = await owner.request(path + "/comments", "POST", voice); assert.equal(saved.status, 201, await saved.text());
    assert.match(await (await owner.request(path + "/comments.txt")).text(), /Transcript: Brake later/);
    assert.match(await (await owner.request(path + "/markers.csv")).text(), /Brake later/);
  } finally { await server.close(); }
});
