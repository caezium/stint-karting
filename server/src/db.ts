import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const DATA_DIR = resolve(__dirname, "..", "data");
const DB_PATH = resolve(DATA_DIR, "stint.db");

mkdirSync(DATA_DIR, { recursive: true });

export const db = new DatabaseSync(DB_PATH);
db.exec("PRAGMA journal_mode = WAL");
db.exec("PRAGMA foreign_keys = ON");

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
  body TEXT NOT NULL,
  drawing_json TEXT,
  resolved INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_comments_clip ON comments(clip_id, t_seconds, created_at);
CREATE INDEX IF NOT EXISTS idx_comments_parent ON comments(parent_comment_id);
`);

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
  video_mime: string | null;
  video_size: number | null;
  video_duration_seconds: number | null;
  thumb_filename: string | null;
  workflow_status: string;
  sort_order: number;
  created_at: string;
};

export type CommentRow = {
  id: string;
  clip_id: string;
  parent_comment_id: string | null;
  t_seconds: number | null;
  author_name: string;
  author_role: string;
  body: string;
  drawing_json: string | null;
  resolved: number;
  created_at: string;
  updated_at: string;
};
