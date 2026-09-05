import { DatabaseSync } from "node:sqlite";
import { resolve } from "node:path";
import { DATA_DIR } from "./storage.js";

const DB_PATH = resolve(DATA_DIR, "stint.db");

export const db = new DatabaseSync(DB_PATH);
db.exec("PRAGMA journal_mode = WAL");
db.exec("PRAGMA foreign_keys = ON");
db.exec("PRAGMA busy_timeout = 5000");

db.exec(`
CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT,
  owner_key TEXT NOT NULL,
  share_token TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS clips (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  video_filename TEXT,
  video_mime TEXT,
  video_size INTEGER,
  video_duration_seconds REAL,
  thumb_filename TEXT,
  workflow_status TEXT NOT NULL DEFAULT 'review',  -- 'review' | 'rework' | 'done'
  sort_order INTEGER NOT NULL DEFAULT 0,
  -- Telemetry / data overlay (all optional, populated when a CSV is uploaded)
  data_filename TEXT,
  data_mime TEXT,
  data_size INTEGER,
  data_format TEXT,                  -- 'aim_csv' | 'racebox_csv' | 'gopro_te' | 'generic_csv'
  data_row_count INTEGER,
  data_duration_seconds REAL,
  data_channels_json TEXT,           -- JSON array of {key, displayName, unit, min, max}
  data_sync_offset_seconds REAL NOT NULL DEFAULT 0,  -- video_t = data_t + offset
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_clips_project ON clips(project_id, sort_order);

CREATE TABLE IF NOT EXISTS comments (
  id TEXT PRIMARY KEY,
  clip_id TEXT NOT NULL REFERENCES clips(id) ON DELETE CASCADE,
  parent_comment_id TEXT REFERENCES comments(id) ON DELETE CASCADE,
  t_seconds REAL,
  author_name TEXT NOT NULL,
  author_role TEXT NOT NULL,  -- 'owner' | 'guest'
  body TEXT NOT NULL,           -- can be empty when the comment is purely a voice note
  drawing_json TEXT,
  resolved INTEGER NOT NULL DEFAULT 0,
  -- Voice note (optional)
  audio_filename TEXT,
  audio_mime TEXT,
  audio_size INTEGER,
  audio_duration_seconds REAL,
  audio_peaks_json TEXT,        -- JSON array of normalized peaks (0..1) for waveform render
  transcript TEXT,              -- optional, populated by transcribe action
  -- Status tag (separate axis from resolved, matches flask "Done"/"Important")
  status_tag TEXT,              -- NULL | 'done' | 'important'
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_comments_clip ON comments(clip_id, t_seconds, created_at);
CREATE INDEX IF NOT EXISTS idx_comments_parent ON comments(parent_comment_id);

-- Laps. Boundaries are stored in DATA time, not video time, so re-syncing the
-- telemetry offset slides every lap with it (video_t = data_t + offset). When a
-- clip has no telemetry, offset is 0 and the two are the same thing.
CREATE TABLE IF NOT EXISTS laps (
  id TEXT PRIMARY KEY,
  clip_id TEXT NOT NULL REFERENCES clips(id) ON DELETE CASCADE,
  lap_number INTEGER NOT NULL,
  start_t REAL NOT NULL,
  end_t REAL,                                -- NULL = lap never completed (data ran out)
  source TEXT NOT NULL DEFAULT 'telemetry',  -- 'telemetry' | 'manual'
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_laps_clip ON laps(clip_id, start_t);

-- Chapters — named ranges over the VIDEO timeline (they're authored against
-- what you see, not against the logger).
CREATE TABLE IF NOT EXISTS chapters (
  id TEXT PRIMARY KEY,
  clip_id TEXT NOT NULL REFERENCES clips(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  start_t REAL NOT NULL,
  end_t REAL NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_chapters_clip ON chapters(clip_id, start_t);
`);

// Lightweight migrations for existing DBs (idempotent).
function tryAddColumn(table: string, def: string) {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all();
  if (!columns.some((column) => column.name === def.split(" ")[0])) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${def}`);
  }
}
tryAddColumn("comments", "author_id TEXT");
tryAddColumn("comments", "audio_filename TEXT");
tryAddColumn("comments", "audio_mime TEXT");
tryAddColumn("comments", "audio_size INTEGER");
tryAddColumn("comments", "audio_duration_seconds REAL");
tryAddColumn("comments", "audio_peaks_json TEXT");
tryAddColumn("comments", "transcript TEXT");
tryAddColumn("comments", "status_tag TEXT");
db.exec("CREATE INDEX IF NOT EXISTS idx_comments_status ON comments(clip_id, status_tag)");

// Telemetry overlay columns on existing `clips` rows
tryAddColumn("clips", "data_source_filename TEXT");
tryAddColumn("clips", "video_width INTEGER");
tryAddColumn("clips", "video_height INTEGER");
tryAddColumn("clips", "video_fps_num INTEGER");
tryAddColumn("clips", "video_fps_den INTEGER");
tryAddColumn("clips", "data_filename TEXT");
tryAddColumn("clips", "data_mime TEXT");
tryAddColumn("clips", "data_size INTEGER");
tryAddColumn("clips", "data_format TEXT");
tryAddColumn("clips", "data_row_count INTEGER");
tryAddColumn("clips", "data_duration_seconds REAL");
tryAddColumn("clips", "data_channels_json TEXT");
tryAddColumn("clips", "data_sync_offset_seconds REAL NOT NULL DEFAULT 0");

export type ProjectRow = {
  id: string;
  name: string;
  description: string | null;
  owner_key: string;
  share_token: string;
  created_at: string;
};

export type ClipRow = {
  id: string;
  project_id: string;
  name: string;
  video_filename: string | null;
  video_width: number | null;
  video_height: number | null;
  video_fps_num: number | null;
  video_fps_den: number | null;
  data_source_filename: string | null;
  video_mime: string | null;
  video_size: number | null;
  video_duration_seconds: number | null;
  thumb_filename: string | null;
  workflow_status: string;
  sort_order: number;
  data_filename: string | null;
  data_mime: string | null;
  data_size: number | null;
  data_format: string | null;
  data_row_count: number | null;
  data_duration_seconds: number | null;
  data_channels_json: string | null;
  data_sync_offset_seconds: number;
  created_at: string;
};

export type LapRow = {
  id: string;
  clip_id: string;
  lap_number: number;
  start_t: number;
  end_t: number | null;
  source: string;
  is_out_lap: number;
  created_at: string;
};

export type ChapterRow = {
  id: string;
  clip_id: string;
  title: string;
  start_t: number;
  end_t: number;
  created_at: string;
};

export type CommentRow = {
  id: string;
  clip_id: string;
  parent_comment_id: string | null;
  t_seconds: number | null;
  author_name: string;
  author_id: string | null;
  author_role: string;
  body: string;
  drawing_json: string | null;
  resolved: number;
  audio_filename: string | null;
  audio_mime: string | null;
  audio_size: number | null;
  audio_duration_seconds: number | null;
  audio_peaks_json: string | null;
  transcript: string | null;
  status_tag: string | null;
  created_at: string;
  updated_at: string;
};

/** Synchronous operations either commit together or leave the prior state intact. */
let transactionDepth = 0;
export function transaction<T>(operation: () => T): T {
  const level = ++transactionDepth;
  const savepoint = `stint_${level}`;
  try {
    db.exec(level === 1 ? "BEGIN IMMEDIATE" : `SAVEPOINT ${savepoint}`);
    try {
      const result = operation();
      db.exec(level === 1 ? "COMMIT" : `RELEASE ${savepoint}`);
      return result;
    } catch (error) {
      if (level === 1) db.exec("ROLLBACK");
      else { db.exec(`ROLLBACK TO ${savepoint}`); db.exec(`RELEASE ${savepoint}`); }
      throw error;
    }
  } finally { transactionDepth--; }
}

db.exec(`CREATE TABLE IF NOT EXISTS file_gc (kind TEXT NOT NULL, filename TEXT NOT NULL, PRIMARY KEY (kind, filename))`);

// Preserve the old first-logger-block classification once, without reclassifying
// a manually marked first crossing as an incomplete out lap.
if (!db.prepare("PRAGMA table_info(laps)").all().some((c) => c.name === "is_out_lap")) {
  transaction(() => {
    db.exec("ALTER TABLE laps ADD COLUMN is_out_lap INTEGER NOT NULL DEFAULT 0");
    db.exec("UPDATE laps SET is_out_lap = 1 WHERE source = 'telemetry' AND start_t = (SELECT MIN(other.start_t) FROM laps other WHERE other.clip_id = laps.clip_id)");
  });
}
