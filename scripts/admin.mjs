#!/usr/bin/env node
import { DatabaseSync, backup } from "node:sqlite";
import { existsSync, readdirSync, mkdirSync, writeFileSync, cpSync } from "node:fs";
import { basename, dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const dataDir = resolve(process.env.STINT_DATA_DIR ?? join(root, "server", "data"));
const folders = { video: "videos", thumb: "thumbs", telemetry: "telemetry", audio: "audio" };
function openDatabase() {
  const path = join(dataDir, "stint.db");
  if (!existsSync(path)) throw new Error(`No database at ${path}. Start Stint or set STINT_DATA_DIR.`);
  return new DatabaseSync(path, { readOnly: true });
}
function safeFile(kind, filename) {
  if (!filename || basename(filename) !== filename || filename === "." || filename === ".." || filename.includes("\\")) throw new Error("Invalid stored file path");
  return join(dataDir, folders[kind], filename);
}
function inspect(db) {
  const tables = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((row) => row.name));
  const references = [];
  const clips = db.prepare("SELECT * FROM clips").all();
  for (const clip of clips) {
    for (const [kind, column] of [["video", "video_filename"], ["thumb", "thumb_filename"], ["telemetry", "data_filename"], ["telemetry", "data_source_filename"]]) {
      if (clip[column]) references.push({ kind, filename: clip[column], clipId: clip.id, clipName: clip.name });
    }
    if (clip.data_filename?.startsWith(`${clip.id}.`)) for (const ext of ["xrk", "xrz", "drk"]) {
      if (existsSync(safeFile("telemetry", `${clip.id}.${ext}`))) references.push({ kind: "telemetry", filename: `${clip.id}.${ext}`, clipId: clip.id, clipName: clip.name });
    }
  }
  for (const comment of db.prepare("SELECT id, clip_id, audio_filename FROM comments WHERE audio_filename IS NOT NULL").all()) references.push({ kind: "audio", filename: comment.audio_filename, commentId: comment.id, clipId: comment.clip_id });
  if (tables.has("sessions")) for (const session of db.prepare("SELECT id, original_file, csv_file FROM sessions").all()) {
    for (const filename of new Set([session.original_file, session.csv_file])) if (filename) references.push({ kind: "telemetry", filename, sessionId: session.id });
  }
  if (tables.has("session_recordings")) for (const recording of db.prepare("SELECT id, session_id, owned_file FROM session_recordings WHERE owned_file IS NOT NULL").all()) references.push({ kind: "video", filename: recording.owned_file, sessionId: recording.session_id, recordingId: recording.id });
  if (tables.has("session_debriefs")) for (const debrief of db.prepare("SELECT id, session_id, audio_file FROM session_debriefs").all()) references.push({ kind: "audio", filename: debrief.audio_file, sessionId: debrief.session_id, debriefId: debrief.id });
  const missing = [], invalidPaths = [], used = new Set();
  for (const ref of references) {
    try { const path = safeFile(ref.kind, ref.filename); used.add(path); if (!existsSync(path)) missing.push(ref); }
    catch { invalidPaths.push(ref); }
  }
  const unreferenced = [];
  for (const [kind, folder] of Object.entries(folders)) {
    const path = join(dataDir, folder);
    for (const filename of existsSync(path) ? readdirSync(path) : []) {
      if (!filename.startsWith(".") && !used.has(join(path, filename))) unreferenced.push({ kind, filename });
    }
  }
  const invalidJson = [];
  for (const [table, columns] of [["clips", ["data_channels_json"]], ["comments", ["drawing_json", "audio_peaks_json"]], ["session_entries", ["context_json", "source_json"]], ["session_recordings", ["segments_json"]], ["session_debriefs", ["context_json"]], ["debrief_drafts", ["segments_json", "contexts_json"]]]) {
    if (!tables.has(table)) continue;
    const available = new Set(db.prepare(`PRAGMA table_info(${table})`).all().map((row) => row.name));
    const present = columns.filter((column) => available.has(column));
    if (!present.length) continue;
    for (const row of db.prepare(`SELECT id, ${present.join(",")} FROM ${table}`).all()) for (const column of present) {
      if (row[column]) try { JSON.parse(row[column]); } catch { invalidJson.push({ table, id: row.id, column }); }
    }
  }
  return {
    dataDir,
    integrity: db.prepare("PRAGMA quick_check").all().map((row) => Object.values(row)[0]),
    foreignKeyViolations: db.prepare("PRAGMA foreign_key_check").all(),
    counts: Object.fromEntries(["projects", "clips", "comments", "laps", "chapters", "sessions", "session_entries", "session_recordings", "session_debriefs", "debrief_drafts"].filter((table) => tables.has(table)).map((table) => [table, db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n])),
    missing, invalidPaths, invalidJson, unreferenced,
  };
}
async function main() {
  const [command, argument] = process.argv.slice(2);
  if (!command || command === "help") {
    console.log("Usage: node scripts/admin.mjs doctor | access [project-id] | backup <new-directory>\nSet STINT_DATA_DIR for a different store; STINT_URL sets the browser URL.\nStop Stint before a complete database-and-media backup."); return;
  }
  const db = openDatabase();
  try {
    if (command === "doctor") {
      const report = inspect(db); console.log(JSON.stringify(report, null, 2));
      if (report.integrity.some((row) => row !== "ok") || report.foreignKeyViolations.length || report.missing.length || report.invalidPaths.length || report.invalidJson.length) process.exitCode = 2;
    } else if (command === "access") {
      if (!argument) { console.log(JSON.stringify(db.prepare("SELECT id, name FROM projects ORDER BY created_at DESC").all(), null, 2)); return; }
      const project = db.prepare("SELECT id, owner_key FROM projects WHERE id = ?").get(argument);
      if (!project) throw new Error("Project not found");
      const url = new URL(`/restore/${project.id}`, process.env.STINT_URL ?? "http://127.0.0.1:4040");
      if (!["http:", "https:"].includes(url.protocol)) throw new Error("STINT_URL must use HTTP or HTTPS");
      url.hash = new URLSearchParams({ key: project.owner_key }).toString();
      console.log(url.href);
    } else if (command === "backup") {
      if (!argument) throw new Error("A new backup directory is required");
      const target = resolve(argument);
      if (target === dataDir || target.startsWith(dataDir + sep)) throw new Error("Backup must be outside the live data directory");
      // Never mix a backup with an existing directory or overwrite an older copy.
      mkdirSync(target, { mode: 0o700 });
      writeFileSync(join(target, "INCOMPLETE"), "Backup in progress\n", { mode: 0o600 });
      await backup(db, join(target, "stint.db"));
      for (const name of readdirSync(dataDir)) {
        if (name.startsWith("stint.db") || name === "uploads") continue;
        cpSync(join(dataDir, name), join(target, name), { recursive: true, errorOnExist: true, force: false });
      }
      const check = new DatabaseSync(join(target, "stint.db"), { readOnly: true });
      try { if (check.prepare("PRAGMA quick_check").get().quick_check !== "ok") throw new Error("Backup integrity check failed"); } finally { check.close(); }
      const { unlinkSync } = await import("node:fs"); unlinkSync(join(target, "INCOMPLETE"));
      writeFileSync(join(target, "backup.json"), JSON.stringify({ createdAt: new Date().toISOString(), source: dataDir, ...inspect(db) }, null, 2), { mode: 0o600 });
      console.log(`Backup saved: ${target}`);
    } else throw new Error("Unknown command. Run node scripts/admin.mjs help");
  } finally { db.close(); }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch((error) => { console.error(error.message); process.exitCode = 1; });
