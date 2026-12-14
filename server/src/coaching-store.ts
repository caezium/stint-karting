import { nanoid } from "nanoid";
import type { Session, SessionLap, HistoryEntry, ReviewContext } from "@stint/shared";
import { decodeContext } from "@stint/shared";
import { db, transaction } from "./db.js";
import { classifyLaps, derivedLapsFromCounter, plausibleLaps } from "./laps.js";
import type { ParsedTelemetry } from "@stint/shared/telemetry";
import { HttpError } from "./http.js";
import { number, object, text } from "./validation.js";
import type { StoredFile } from "./files.js";

db.exec(`
CREATE TABLE IF NOT EXISTS drivers (
  id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name TEXT NOT NULL COLLATE NOCASE, UNIQUE(project_id, name)
);
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  driver_id TEXT REFERENCES drivers(id) ON DELETE SET NULL, name TEXT NOT NULL, track TEXT NOT NULL DEFAULT '',
  original_name TEXT, original_file TEXT, csv_file TEXT, conversion_error TEXT,
  duration REAL, row_count INTEGER, created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_sessions_project ON sessions(project_id, created_at);
CREATE TABLE IF NOT EXISTS session_laps (
  id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  lap_number INTEGER NOT NULL, start_t REAL NOT NULL, end_t REAL, is_out_lap INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS session_entries (
  id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK(kind IN ('note','setup','reflection')), body TEXT NOT NULL,
  context_json TEXT, effective_at TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS session_recordings (
  id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  name TEXT NOT NULL, external_path TEXT, owned_file TEXT, fingerprint TEXT,
  duration REAL NOT NULL, offset REAL NOT NULL DEFAULT 0, segments_json TEXT,
  CHECK ((external_path IS NOT NULL AND owned_file IS NULL AND segments_json IS NULL)
    OR (external_path IS NULL AND owned_file IS NOT NULL AND segments_json IS NOT NULL))
);
`);

export const dbString = (value: unknown): string => { if (typeof value !== "string") throw new Error("Invalid stored string"); return value; };
export const dbNullableString = (value: unknown): string | null => value === null ? null : dbString(value);
export const dbNumber = (value: unknown): number => { if (typeof value !== "number" || !Number.isFinite(value)) throw new Error("Invalid stored number"); return value; };

function wireSession(row: Record<string, unknown>): Session {
  const common = { id: dbString(row.id), projectId: dbString(row.project_id), name: dbString(row.name), driverId: dbNullableString(row.driver_id), driverName: dbNullableString(row.driver_name), track: dbString(row.track), createdAt: dbString(row.created_at), originalName: dbNullableString(row.original_name) };
  const csv = dbNullableString(row.csv_file), original = dbNullableString(row.original_file);
  if (csv) return { ...common, data: { kind: "ready", duration: dbNumber(row.duration), rowCount: dbNumber(row.row_count) } };
  if (original) return { ...common, data: { kind: "unconverted", reason: dbNullableString(row.conversion_error) ?? "Logger file requires conversion" } };
  return { ...common, data: { kind: "none" } };
}
const sessionQuery = "SELECT s.*, d.name AS driver_name FROM sessions s LEFT JOIN drivers d ON d.id = s.driver_id";
export function listSessions(projectId: string): Session[] { return db.prepare(`${sessionQuery} WHERE s.project_id = ? ORDER BY s.created_at DESC, s.rowid DESC`).all(projectId).map(wireSession); }
export function sessionRow(projectId: string, sessionId: string) {
  const row = db.prepare(`${sessionQuery} WHERE s.project_id = ? AND s.id = ?`).get(projectId, sessionId);
  if (!row) throw new HttpError(404, "Session not found");
  return row;
}
export function getSession(projectId: string, sessionId: string) { return wireSession(sessionRow(projectId, sessionId)); }
export function createSession(projectId: string, input: unknown): Session {
  const data = object(input), name = text(data.name, "Session name", 200);
  const driverName = data.driverName ? text(data.driverName, "Driver name", 100) : null;
  const track = typeof data.track === "string" ? data.track.trim().slice(0, 200) : "";
  return transaction(() => {
    let driverId: string | null = null;
    if (driverName) {
      db.prepare("INSERT OR IGNORE INTO drivers (id,project_id,name) VALUES (?,?,?)").run(nanoid(12), projectId, driverName);
      driverId = dbString(db.prepare("SELECT id FROM drivers WHERE project_id = ? AND name = ?").get(projectId, driverName)?.id);
    }
    const id = nanoid(12);
    db.prepare("INSERT INTO sessions (id,project_id,driver_id,name,track) VALUES (?,?,?,?,?)").run(id, projectId, driverId, name, track);
    return getSession(projectId, id);
  });
}
export function sessionLaps(sessionId: string): SessionLap[] {
  return classifyLaps(db.prepare("SELECT * FROM session_laps WHERE session_id = ? ORDER BY start_t").all(sessionId).map((row) => ({
    id: dbString(row.id), sessionId, lapNumber: dbNumber(row.lap_number), startT: dbNumber(row.start_t), endT: row.end_t === null ? null : dbNumber(row.end_t),
    source: "telemetry" as const, isOutLap: row.is_out_lap === 1, createdAt: dbString(row.created_at),
  })));
}
export function insertSessionLaps(sessionId: string, parsed: ParsedTelemetry) {
  const counter = parsed.channels.find((channel) => channel.key === "lap");
  if (!counter) return;
  const insert = db.prepare("INSERT INTO session_laps (id,session_id,lap_number,start_t,end_t,is_out_lap) VALUES (?,?,?,?,?,?)");
  for (const lap of plausibleLaps(derivedLapsFromCounter(parsed.t, counter.values))) insert.run(nanoid(12), sessionId, lap.lapNumber, lap.startT, lap.endT, lap.isOutLap ? 1 : 0);
}
export function reviewContext(value: unknown, projectId: string, sessionId: string): ReviewContext | null {
  if (value === null || value === undefined) return null;
  const raw = object(value), dataTime = number(raw.dataTime, "Review time", -86400, 7 * 86400);
  getSession(projectId, sessionId);
  const lapId = raw.lapId == null ? null : text(raw.lapId, "Lap", 100);
  if (lapId && !sessionLaps(sessionId).some((lap) => lap.id === lapId && dataTime >= lap.startT && (lap.endT === null || dataTime <= lap.endT))) throw new HttpError(400, "Review time does not belong to this lap");
  let reference: ReviewContext["reference"] = null;
  if (raw.reference != null) {
    const ref = object(raw.reference), referenceId = text(ref.sessionId, "Reference session", 100), referenceLap = text(ref.lapId, "Reference lap", 100);
    getSession(projectId, referenceId);
    if (!sessionLaps(referenceId).some((lap) => lap.id === referenceLap)) throw new HttpError(400, "Reference lap not found");
    reference = { sessionId: referenceId, lapId: referenceLap };
  }
  let video: ReviewContext["video"] = null;
  if (raw.video != null) {
    const source = object(raw.video), recordingId = text(source.recordingId, "Source recording", 100);
    const recording = db.prepare("SELECT duration FROM session_recordings WHERE id=? AND session_id=?").get(recordingId, sessionId);
    if (!recording) throw new HttpError(400, "Source recording does not belong to this session");
    video = { recordingId, sourceTime: number(source.sourceTime, "Source frame time", 0, dbNumber(recording.duration)) };
  }
  return { dataTime, lapId, reference, video };
}
export function entries(_projectId: string, sessionId: string): HistoryEntry[] {
  return db.prepare("SELECT * FROM session_entries WHERE session_id = ? ORDER BY created_at, rowid").all(sessionId).map((row) => {
    const kind = row.kind;
    if (kind !== "note" && kind !== "setup" && kind !== "reflection") throw new Error("Invalid entry kind");
    const source = row.source_json == null ? null : object(JSON.parse(dbString(row.source_json)));
    return { id: dbString(row.id), sessionId, kind, body: dbString(row.body), effectiveAt: dbNullableString(row.effective_at), createdAt: dbString(row.created_at), updatedAt: dbString(row.updated_at),
      context: row.context_json === null ? null : decodeContext(JSON.parse(dbString(row.context_json))), source: source ? { debriefId: dbString(source.debriefId), sessionId: dbString(source.sessionId) } : null };
  });
}
export function sessionFiles(projectId: string, sessionId?: string): StoredFile[] {
  const files: StoredFile[] = [];
  const rows = db.prepare("SELECT id, original_file, csv_file FROM sessions WHERE project_id = ?").all(projectId);
  for (const row of rows) {
    if (sessionId && row.id !== sessionId) continue;
    for (const filename of new Set([row.original_file, row.csv_file])) if (typeof filename === "string") files.push({ kind: "telemetry", filename });
    for (const media of db.prepare("SELECT owned_file FROM session_recordings WHERE session_id = ? AND owned_file IS NOT NULL").all(dbString(row.id))) files.push({ kind: "video", filename: dbString(media.owned_file) });
    for (const audio of db.prepare("SELECT audio_file FROM session_debriefs WHERE session_id = ?").all(dbString(row.id))) files.push({ kind: "audio", filename: dbString(audio.audio_file) });
  }
  return files;
}
