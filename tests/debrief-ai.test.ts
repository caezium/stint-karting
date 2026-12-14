import { test, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dataDir = await mkdtemp(join(tmpdir(), "stint-ai-test-"));
process.env.STINT_DATA_DIR = dataDir;
const { generateNotes, parseGeneratedNotes, parseTranscript, transcribeDebrief } = await import("../server/src/debrief-ai.js");
after(() => rm(dataDir, { recursive: true, force: true }));
const segments = [{ id: 0, start: 0, end: 1, text: "The rear felt loose on entry." }];
const generated = { notes: [{ kind: "reflection", body: "Rear felt loose on entry.", segmentIds: [0] }] };

test("AI pipeline transcodes a disposable recording and validates timestamped, source-backed drafts", async () => {
  const voice = join(dataDir, "voice.webm");
  execFileSync("ffmpeg", ["-nostdin", "-v", "error", "-f", "lavfi", "-i", "sine=frequency=440:duration=1", "-c:a", "libopus", voice]);
  const requests: string[] = [];
  const transport: typeof fetch = async (url, options) => {
    assert.equal(new Headers(options?.headers).get("Authorization"), "Bearer fixture-key");
    const target = String(url); requests.push(target);
    if (target.endsWith("/audio/transcriptions")) {
      assert(options?.body instanceof FormData);
      assert.equal(options.body.get("model"), "whisper-1"); assert.equal(options.body.get("response_format"), "verbose_json");
      const audio = options.body.get("file"); assert(audio instanceof Blob && audio.size > 0);
      return Response.json({ segments });
    }
    assert.equal(target, "https://api.openai.com/v1/responses"); assert.equal(typeof options?.body, "string");
    const body = JSON.parse(String(options?.body)); assert.equal(body.store, false); assert.equal(body.text.format.strict, true);
    assert.match(body.instructions, /Do not add coaching advice/);
    return Response.json({ status: "completed", output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify(generated) }] }] });
  };
  const signal = AbortSignal.timeout(5000);
  const transcript = await transcribeDebrief({ path: voice, apiKey: "fixture-key", signal, transport });
  assert.deepEqual(transcript, segments);
  assert.deepEqual(await generateNotes({ segments: transcript, apiKey: "fixture-key", signal, transport }), generated.notes);
  assert.equal(requests.length, 2); assert.deepEqual(await readdir(join(dataDir, "uploads")), []);
});
test("AI output cannot cite invented segments or leak an upstream key error", async () => {
  assert.throws(() => parseGeneratedNotes({ notes: [{ kind: "note", body: "Invented", segmentIds: [999] }] }, segments), /nonexistent/);
  assert.throws(() => parseTranscript({ segments: [{ start: 5, end: 1, text: "Invalid clock" }] }), /timestamps/);
  await assert.rejects(generateNotes({ segments, apiKey: "fixture-key", signal: AbortSignal.timeout(1000), transport: async () => new Response("private credential details", { status: 401 }) }), (error: unknown) => error instanceof Error && error.message.includes("401") && !error.message.includes("credential details"));
});
