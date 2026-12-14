import { test } from "node:test";
import assert from "node:assert/strict";
import { parseTelemetryCsv } from "../shared/src/telemetry.js";
import { deltaAtProgress, lapSeries } from "../shared/src/lap-comparison.js";
import { dataToRecording, recordingToData, recordingToSource, sourceToRecording, type SessionRecording } from "../shared/src/coaching.js";

test("independent recordings preserve RPM, exact lap boundaries and endpoint delta", () => {
  const make = (duration: number, rpm: number) => parseTelemetryCsv("Time,Speed [km/h],RPM\n" + Array.from({ length: duration + 1 }, (_, i) => `${i},${360 / duration},${rpm}`).join("\n"));
  const a = lapSeries(make(10, 9000), { startT: 0.25, endT: 9.75 });
  const b = lapSeries(make(12, 12000), { startT: 0.5, endT: 11.5 });
  assert.equal(a.kind, "ready"); assert.equal(b.kind, "ready");
  if (a.kind !== "ready" || b.kind !== "ready") return;
  assert.equal(a.series.channels.rpm?.[0], 9000); assert.equal(b.series.channels.rpm?.[0], 12000);
  assert.equal(a.series.elapsed.at(-1), 9.5);
  assert.equal(deltaAtProgress(a.series, b.series, 0), 0);
  assert.equal(deltaAtProgress(a.series, b.series, 100), -1.5);
  assert(Math.abs(deltaAtProgress(a.series, b.series, 50)! + 0.75) < 1e-9);
  for (let x = 0; x <= 100; x += 5) assert.equal(deltaAtProgress(a.series, a.series, x), 0);
  const stopped = lapSeries(parseTelemetryCsv("Time,Speed\n0,36\n1,36\n2,0\n3,0"), { startT: 0, endT: 3 });
  const moving = lapSeries(make(3, 9000), { startT: 0, endT: 3 });
  assert(stopped.kind === "ready" && moving.kind === "ready");
  assert.equal(deltaAtProgress(stopped.series, moving.series, 100), 0, "A stationary tail must not shorten the measured lap time");
});
test("missing speed, incomplete laps and sample gaps do not produce fabricated delta", () => {
  const data = parseTelemetryCsv("Time,RPM\n0,9000\n1,9500\n2,10000");
  assert.equal(lapSeries(data, { startT: 0, endT: 2 }).kind, "unavailable");
  const gap = parseTelemetryCsv("Time,Speed\n0,50\n1,50\n8,50");
  assert.equal(lapSeries(gap, { startT: 0, endT: 8 }).kind, "unavailable");
  assert.equal(lapSeries(gap, { startT: 2, endT: 3 }).kind, "unavailable");
  assert.equal(lapSeries(gap, { startT: 0, endT: null }).kind, "unavailable");
});
test("montage time maps back to source telemetry and does not interpolate through removed sections", () => {
  const clip: SessionRecording = { id: "kept", sessionId: "session", name: "Corners", duration: 7, available: true,
    source: { kind: "excerpt", segments: [
      { sourceId: "card", sourceStart: 15, dataStart: 10, duration: 3, outputStart: 0 },
      { sourceId: "card", sourceStart: 45, dataStart: 40, duration: 4, outputStart: 3 },
    ] } };
  assert.equal(dataToRecording(clip, 11), 1); assert.equal(dataToRecording(clip, 41), 4);
  assert.equal(recordingToData(clip, 4), 41); assert.equal(dataToRecording(clip, 25), null);
  const original = recordingToSource(clip, 4);
  assert.deepEqual(original, { recordingId: "card", sourceTime: 46 });
  assert.equal(sourceToRecording(clip, original!), 4);
  assert.equal(sourceToRecording(clip, { recordingId: "card", sourceTime: 30 }), null);
  const source: SessionRecording = { ...clip, id: "card", duration: 60, source: { kind: "external", offset: 20 } };
  assert.equal(sourceToRecording(source, original!), 46, "Changing sync must not move a source frame");
});
