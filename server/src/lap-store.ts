import { readFileSync } from "node:fs";
import { nanoid } from "nanoid";
import { parseTelemetryCsv, type ParsedTelemetry } from "@stint/shared/telemetry";
import { db, transaction, type ClipRow, type LapRow } from "./db.js";
import { filePath } from "./files.js";
import { derivedLapsFromCounter, plausibleLaps } from "./laps.js";
import { HttpError } from "./http.js";

export function listLaps(clipId: string): LapRow[] {
  return db.prepare("SELECT * FROM laps WHERE clip_id = ? ORDER BY start_t, id").all(clipId) as LapRow[];
}
/** The next boundary owns the end; every mutation maintains one non-overlapping set. */
export function normalizeLaps(clipId: string) {
  const rows = listLaps(clipId);
  const update = db.prepare("UPDATE laps SET lap_number = ?, end_t = ? WHERE id = ?");
  rows.forEach((row, i) => update.run(i + 1, rows[i + 1]?.start_t ?? null, row.id));
}
export function replaceDetectedLaps(clipId: string, parsed: ParsedTelemetry): number {
  const generated = parsed.series.lap ? plausibleLaps(derivedLapsFromCounter(parsed.t, parsed.series.lap)) : [];
  return transaction(() => {
    db.prepare("DELETE FROM laps WHERE clip_id = ? AND source = 'telemetry'").run(clipId);
    const manual = listLaps(clipId);
    const insert = db.prepare("INSERT INTO laps (id, clip_id, lap_number, start_t, end_t, source, is_out_lap) VALUES (?, ?, ?, ?, NULL, 'telemetry', ?)");
    let count = 0;
    for (const lap of generated) {
      // A manual crossing at the same instant takes precedence and keeps its id.
      if (manual.some((row) => Math.abs(row.start_t - lap.startT) < 0.25)) continue;
      insert.run(nanoid(12), clipId, 0, lap.startT, lap.isOutLap ? 1 : 0);
      count++;
    }
    normalizeLaps(clipId);
    return count;
  });
}
export function redetectLaps(clip: ClipRow): number {
  if (!clip.data_filename || clip.data_format === "aim_xrk_unconverted") throw new HttpError(422, "Attach a converted telemetry CSV first");
  let parsed: ParsedTelemetry;
  try { parsed = parseTelemetryCsv(readFileSync(filePath("telemetry", clip.data_filename), "utf8")); }
  catch (error) { throw new HttpError(422, error instanceof Error ? error.message : "Telemetry could not be read"); }
  // Explicit detection failure must not discard the existing boundaries.
  if (!parsed.series.lap) throw new HttpError(422, "No lap counter found. Mark crossings manually with L.");
  return replaceDetectedLaps(clip.id, parsed);
}
export function markLap(clip: ClipRow, videoTime: number) {
  transaction(() => {
    const start = videoTime - clip.data_sync_offset_seconds;
    if (listLaps(clip.id).some((row) => Math.abs(row.start_t - start) < 0.25)) throw new HttpError(409, "There's already a lap marked here");
    db.prepare("INSERT INTO laps (id, clip_id, lap_number, start_t, source) VALUES (?, ?, 0, ?, 'manual')").run(nanoid(12), clip.id, start);
    normalizeLaps(clip.id);
  });
}
export function deleteLap(clipId: string, id: string) {
  transaction(() => {
    if (!db.prepare("DELETE FROM laps WHERE id = ? AND clip_id = ?").run(id, clipId).changes) throw new HttpError(404, "Lap not found");
    normalizeLaps(clipId);
  });
}
export function removeTelemetryLaps(clip: ClipRow) {
  db.prepare("DELETE FROM laps WHERE clip_id = ? AND source = 'telemetry'").run(clip.id);
  // Manual crossings keep their position in the video when its data clock goes away.
  db.prepare("UPDATE laps SET start_t = start_t + ? WHERE clip_id = ?").run(clip.data_sync_offset_seconds, clip.id);
  normalizeLaps(clip.id);
}
