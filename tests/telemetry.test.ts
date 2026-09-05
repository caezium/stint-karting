import test from "node:test";
import assert from "node:assert/strict";
import { parseTelemetryCsv, sampleIndexAt, summariseChannels } from "@stint/shared/telemetry";
import { cumulativeDistance } from "../web/src/lib/laps.js";
import { buildTrace, valueAtX, elapsedAtX } from "../web/src/lib/traces.js";
import { startServer, client } from "./server.js";

test("CSV quoting, exact aliases and units have one consistent interpretation", () => {
  const csv = '# Metadata\n"Time [ms]","GPS_Lat","GPS_Lon","Speed [m/s]","Brake [bar]","Lap Time","Lap","Note"\n"0","23.5","113.5","10","0.5","0","1","comma, quote ""here"""\n"1000","23.50001","113.50001","20","1","1","1","two\nlines"\n';
  const p = parseTelemetryCsv(csv);
  assert.deepEqual([...p.t], [0, 1]);
  assert.deepEqual([...p.series.speed!], [36, 72]);
  assert.deepEqual([...p.series.brake!], [0.5, 1]);
  assert.deepEqual([...p.series.lap!], [1, 1]);
  assert.equal(p.series.lat![1], 23.50001);
  assert.equal(p.channels.find((c) => c.key === "brake")!.unit, "bar");
  assert.equal(summariseChannels(p.channels).find((c) => c.key === "speed")!.max, 72);
  assert.equal(parseTelemetryCsv("Elapsed Time;Speed\n0;10\n1;20").series.lap, undefined);
  const units = parseTelemetryCsv("Time,GPS Speed,Throttle\nms,m/s,%\n0,10,0.5\n1000,20,1\n");
  assert.deepEqual([...units.t], [0, 1]);
  assert.deepEqual([...units.series.speed!], [36, 72]);
  assert.deepEqual([...units.series.throttle!], [0.5, 1]);
  assert.deepEqual([...parseTelemetryCsv("Time\tSpeed\n0\t1\n1\t2").t], [0, 1]);
  for (const delimiter of [",", ";", "\t"]) {
    const multiline = `Time${delimiter}Speed${delimiter}Note\n0${delimiter}10${delimiter}"\n"\n1${delimiter}20${delimiter}fine\n`;
    assert.deepEqual([...parseTelemetryCsv(multiline).series.speed!], [10, 20]);
  }
  assert.throws(() => parseTelemetryCsv("Time,Speed\n0,1\n10,2\n5,3"), /increase/);
  assert.throws(() => parseTelemetryCsv("Time,Speed\n0,1\n0,2"), /increase/);
  assert.throws(() => parseTelemetryCsv("Name,Value\na,1\nb,2"), /time column/);
  assert.throws(() => parseTelemetryCsv('Time,Speed\n0,"1'), /quoted/);
  assert.equal(sampleIndexAt(Float64Array.of(0, 1, 2), 1.7), 2);
});
test("GPS distance preserves precision and does not bridge missing fixes", () => {
  const rows = ["Time,GPS_Lat,GPS_Lon,Speed"];
  const radius = 50, count = 4000, lat0 = 23.5, lon0 = 113.5, earth = 6371000;
  for (let i = 0; i <= count; i++) {
    const angle = i / count * Math.PI * 2;
    rows.push(`${i / 80},${lat0 + radius * Math.sin(angle) / earth * 180 / Math.PI},${lon0 + radius * Math.cos(angle) / (earth * Math.cos(lat0 * Math.PI / 180)) * 180 / Math.PI},10`);
  }
  const parsed = parseTelemetryCsv(rows.join("\n"));
  const distance = cumulativeDistance(parsed.series.lat!, parsed.series.lon!);
  assert.ok(Math.abs(distance.at(-1)! - 2 * Math.PI * radius) < 0.01);
  assert.equal(cumulativeDistance(Float64Array.of(23, NaN, 23.0001), Float64Array.of(113, NaN, 113.0001)).at(-1), 0);
});
test("trace readouts and reference deltas interpolate without extrapolating", () => {
  const trace = buildTrace(Float64Array.of(0, 1, 2), Float64Array.of(0, 10, 20), null, "dist")!;
  assert.equal(valueAtX(trace, Float64Array.of(0, 100, 200), 5), 50);
  assert.equal(elapsedAtX(trace, 5), 0.5);
  assert.equal(valueAtX(trace, Float64Array.of(0, 100, 200), 21), null);
});
test("lap mutations preserve manual crossings, interval order and video positions", async () => {
  const server = await startServer();
  const owner = client(server.url);
  try {
    const { project } = await (await owner.request("/api/projects", "POST", { name: "Lap test" })).json();
    const { clip } = await (await owner.request(`/api/projects/${project.id}/clips`, "POST", { name: "Track" })).json();
    const path = `/api/clips/${clip.id}`;
    const upload = (text: string) => { const body = new FormData(); body.append("data", new Blob([text]), "laps.csv"); return owner.request(path + "/data", "POST", body); };
    assert.equal((await upload("Time,Lap,Speed\n0,0,10\n60,1,10\n120,2,10\n180,3,10\n240,4,10")).status, 200);
    await owner.request(path + "/data/sync", "PATCH", { syncOffsetSeconds: 10 });
    const marked = await owner.request(path + "/laps", "POST", { t: 100 });
    const manual = (await marked.json()).laps.find((l: any) => l.source === "manual");
    assert.equal(manual.startT, 90);
    const detection = await owner.request(path + "/laps/detect", "POST");
    assert.equal(detection.status, 200);
    const laps = (await detection.json()).laps;
    assert.equal(laps.find((l: any) => l.id === manual.id).endT, 120);
    for (let i = 0; i < laps.length - 1; i++) assert.equal(laps[i].endT, laps[i + 1].startT);
    const removed = await owner.request(path + "/data", "DELETE");
    const remaining = (await removed.json()).laps;
    assert.equal(remaining.length, 1); assert.equal(remaining[0].startT, 100); assert.equal(remaining[0].lapNumber, 1);
    const second = await owner.request(path + "/laps", "POST", { t: 160 });
    const manualLaps = (await second.json()).laps;
    assert.equal(manualLaps[0].isOutLap, false); assert.equal(manualLaps[0].isBest, true); assert.equal(manualLaps[0].lapTime, 60);
    assert.equal((await owner.request(path + "/chapters", "POST", { title: "Corner", startT: 5, endT: 10 })).status, 201);
    const chapter = (await (await owner.request(path + "/chapters")).json()).chapters[0];
    assert.equal((await owner.request(`${path}/chapters/${chapter.id}`, "PATCH", { startT: -1 })).status, 400);
    assert.equal((await upload("Time,Speed\n0,10\n1,20")).status, 200);
    assert.equal((await owner.request(path + "/laps/detect", "POST")).status, 422);
    assert.equal((await (await owner.request(path + "/laps")).json()).laps.length, 2);
    await owner.request(path + "/laps", "DELETE");
    const reset = await (await upload("Time,Lap,Speed\n0,0,10\n60,1,10\n90,0,10\n130,1,10\n170,2,10")).json();
    assert.equal(reset.laps.find((l: any) => l.startT === 60).lapTime, null);
    assert.equal(reset.laps.find((l: any) => l.isBest).startT, 130);
    const shortReset = await (await upload("Time,Lap,Speed\n0,0,10\n60,1,10\n90,0,10\n90.1,1,10\n150,2,10\n210,3,10")).json();
    assert.equal(shortReset.laps.find((l: any) => l.startT === 60).lapTime, null);
    assert.equal(shortReset.laps.find((l: any) => l.startT === 60).isBest, false);
  } finally { await server.close(); }
});
