import test from "node:test";
import assert from "node:assert/strict";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { WebSocket } from "ws";
import { once } from "node:events";
import { byteRange } from "../server/src/ranges.js";
import { startServer, client } from "./server.js";

test("HTTP byte ranges include suffix, clipping and unsatisfiable cases", () => {
  assert.deepEqual(byteRange("bytes=-3", 10), { start: 7, end: 9 });
  assert.deepEqual(byteRange("bytes=2-99", 10), { start: 2, end: 9 });
  assert.deepEqual(byteRange("bytes=3-", 10), { start: 3, end: 9 });
  for (const value of ["bytes=10-", "bytes=-0", "bytes=5-1", "bytes=-", "bytes=0-1,3-4", "garbagebytes=1-2"]) assert.equal(byteRange(value, 10), null);
});

function audio(body = "0123456789") {
  const form = new FormData();
  form.append("audio", new Blob([body], { type: "audio/webm" }), "voice.webm");
  form.append("durationSeconds", "1");
  form.append("peaks", "[0,0.5,1]");
  return form;
}
function data(body: string) {
  const form = new FormData();
  form.append("data", new Blob([body], { type: "text/csv" }), "logger.csv");
  return form;
}
test("attachments are atomic, guests have separate identities, and deletion cleans entire trees", { timeout: 30000 }, async () => {
  const server = await startServer();
  const owner = client(server.url), guest = client(server.url), other = client(server.url);
  try {
    const projectResponse = await owner.request("/api/projects", "POST", { name: "Regression" });
    assert.match(projectResponse.headers.getSetCookie().join(";"), /HttpOnly/);
    const { project } = await projectResponse.json();
    const { clip } = await (await owner.request(`/api/projects/${project.id}/clips`, "POST", { name: "Clip" })).json();
    const path = `/api/clips/${clip.id}`;
    for (const browser of [guest, other]) assert.equal((await browser.request(`/api/projects/${project.id}/claim`, "POST", { token: project.shareToken })).status, 200);
    const { comment: owned } = await (await owner.request(path + "/comments", "POST", { body: "Owner", t: 0 })).json();
    assert.equal((await owner.request(`${path}/comments/${owned.id}/audio`, "POST", audio())).status, 200);
    assert.equal((await guest.request(`${path}/comments/${owned.id}/audio`, "POST", audio("bad"))).status, 403);
    assert.equal(await (await owner.request(`${path}/comments/${owned.id}/audio`)).text(), "0123456789");
    const suffix = await fetch(server.url + `${path}/comments/${owned.id}/audio`, { headers: { cookie: owner.cookie, range: "bytes=-3" } });
    assert.equal(suffix.status, 206); assert.equal(await suffix.text(), "789");
    const { comment: a } = await (await guest.request(path + "/comments", "POST", { body: "Guest A", authorName: "Same" })).json();
    const { comment: b } = await (await other.request(path + "/comments", "POST", { body: "Guest B", authorName: "Same" })).json();
    assert.notEqual(a.authorId, b.authorId);
    assert.equal((await other.request(`${path}/comments/${a.id}`, "PATCH", { body: "Spoofed" })).status, 403);
    assert.equal((await other.request(`${path}/comments/${a.id}`, "DELETE")).status, 403);
    assert.equal((await guest.request(`${path}/comments/${a.id}`, "PATCH", { body: "Edited" })).status, 200);
    const ws = new WebSocket(server.url.replace("http:", "ws:") + `/ws/projects/${project.id}`, { headers: { cookie: guest.cookie, origin: server.url } });
    await once(ws, "open");
    const event = new Promise<any>((resolve) => ws.on("message", (raw) => { const message = JSON.parse(String(raw)); if (message.type === "comment.created") resolve(message); }));
    const voice = audio(); voice.append("comment", JSON.stringify({ body: "", t: 1 }));
    const posted = await guest.request(path + "/comments", "POST", voice);
    assert.equal(posted.status, 201);
    const postedComment = (await posted.json()).comment;
    assert.equal((await event).comment.id, postedComment.id);
    assert.ok(postedComment.audio);
    ws.close(); await once(ws, "close");
    const countBefore = (await (await guest.request(path + "/comments")).json()).comments.length;
    const malformed = audio(); malformed.append("comment", "{");
    assert.equal((await guest.request(path + "/comments", "POST", malformed)).status, 400);
    assert.equal((await (await guest.request(path + "/comments")).json()).comments.length, countBefore);
    const csv = "Time,Speed\n0,10\n1,20\n";
    const initial = await owner.request(path + "/data", "POST", data(csv));
    assert.equal(initial.status, 200);
    const filename = (await initial.json()).clip.data.filename;
    assert.equal((await owner.request(path + "/data", "POST", data("Not telemetry"))).status, 400);
    assert.equal(await (await owner.request(path + "/data")).text(), csv);
    const replacement = await owner.request(path + "/data", "POST", data(csv.replace("10", "90")));
    assert.equal(replacement.status, 200);
    assert.notEqual((await replacement.json()).clip.data.filename, filename);
    assert.equal((await owner.request(path, "PATCH", { sortOrder: {} })).status, 400);
    assert.deepEqual(await readdir(join(server.dataDir, "uploads")), []);
    const replyForm = audio(); replyForm.append("comment", JSON.stringify({ body: "Reply", parentCommentId: owned.id }));
    assert.equal((await guest.request(path + "/comments", "POST", replyForm)).status, 201);
    const removed = await owner.request(`${path}/comments/${owned.id}`, "DELETE");
    assert.equal((await removed.json()).deletedIds.length, 2);
    assert.equal((await owner.request(`/api/projects/${project.id}`, "DELETE")).status, 200);
    for (const folder of ["audio", "telemetry", "videos", "uploads"]) assert.deepEqual(await readdir(join(server.dataDir, folder)), []);
  } finally { await server.close(); }
});
