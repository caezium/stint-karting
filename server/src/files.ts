import { mkdtempSync, renameSync, rmSync, unlinkSync, copyFileSync, statSync } from "node:fs";
import { basename, extname, join } from "node:path";
import type { Request, Response, RequestHandler } from "express";
import multer from "multer";
import { nanoid } from "nanoid";
import { db, transaction, type ClipRow, type CommentRow } from "./db.js";
import { VIDEO_DIR, AUDIO_DIR, THUMB_DIR, TELEMETRY_DIR, UPLOAD_DIR } from "./storage.js";
import { HttpError } from "./http.js";

const directories = { video: VIDEO_DIR, audio: AUDIO_DIR, thumb: THUMB_DIR, telemetry: TELEMETRY_DIR };
export type FileKind = keyof typeof directories;
export type StoredFile = { kind: FileKind; filename: string };

export function filePath(kind: FileKind, filename: string): string {
  if (!filename || basename(filename) !== filename || filename === "." || filename === ".." || filename.includes("\\")) {
    throw new Error("Invalid stored filename");
  }
  return join(directories[kind], filename);
}

/** Enqueue inside the row transaction; a failed unlink is retried at startup. */
export function queueRemoval(files: StoredFile[]) {
  const insert = db.prepare("INSERT OR IGNORE INTO file_gc (kind, filename) VALUES (?, ?)");
  for (const file of files) { filePath(file.kind, file.filename); insert.run(file.kind, file.filename); }
}
export function flushRemovals() {
  for (const row of db.prepare("SELECT * FROM file_gc").all()) {
    if (typeof row.kind !== "string" || !(row.kind in directories) || typeof row.filename !== "string") continue;
    try {
      unlinkSync(filePath(row.kind as FileKind, row.filename));
    } catch (error) {
      if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) {
        console.error("File cleanup deferred:", row.kind, row.filename);
        continue;
      }
    }
    db.prepare("DELETE FROM file_gc WHERE kind = ? AND filename = ?").run(row.kind, row.filename);
  }
}

export function telemetryFiles(clip: ClipRow): StoredFile[] {
  const names = new Set([clip.data_filename, clip.data_source_filename]);
  // Old imports used id.csv + id.xrk without recording the source path in SQLite.
  if (clip.data_filename?.startsWith(`${clip.id}.`)) for (const ext of ["xrk", "xrz", "drk"]) names.add(`${clip.id}.${ext}`);
  return [...names].filter((name): name is string => !!name).map((filename) => ({ kind: "telemetry", filename }));
}
export function clipFiles(clip: ClipRow): StoredFile[] {
  const files = telemetryFiles(clip);
  if (clip.video_filename) files.push({ kind: "video", filename: clip.video_filename });
  if (clip.thumb_filename) files.push({ kind: "thumb", filename: clip.thumb_filename });
  for (const row of db.prepare("SELECT audio_filename FROM comments WHERE clip_id = ?").all(clip.id)) {
    if (typeof row.audio_filename === "string") files.push({ kind: "audio", filename: row.audio_filename });
  }
  return files;
}
export function commentThread(id: string): CommentRow[] {
  return db.prepare(`WITH RECURSIVE thread(id) AS (
    SELECT id FROM comments WHERE id = ? UNION SELECT c.id FROM comments c JOIN thread t ON c.parent_comment_id = t.id
  ) SELECT c.* FROM comments c JOIN thread t ON t.id = c.id`).all(id) as CommentRow[];
}

export const maxVideoBytes = () => {
  const gb = Number(process.env.STINT_MAX_VIDEO_GB ?? 30);
  if (!Number.isFinite(gb) || gb <= 0) throw new Error("STINT_MAX_VIDEO_GB must be positive");
  return Math.round(gb * 1024 ** 3);
};
const limits = { video: maxVideoBytes(), audio: 50 * 1024 ** 2, data: 200 * 1024 ** 2 };
const extensions = { video: /\.(mp4|mov|m4v|webm|mkv)$/i, audio: /\.(webm|ogg|m4a|mp4|mp3|wav)$/i, data: /\.(csv|tsv|txt|xrk|xrz|drk)$/i };

/** Unique immutable filenames make replacement atomic and invalidate browser caches. */
export class Upload {
  private published: StoredFile[] = [];
  private committed = false;
  constructor(readonly file: Pick<Express.Multer.File, "path" | "originalname" | "size">, readonly directory: string) {}
  publish(kind: FileKind, path = this.file.path, extension = extname(this.file.originalname).toLowerCase()): string {
    if (!/^\.[a-z0-9]{1,8}$/.test(extension)) throw new HttpError(400, "Unsupported file extension");
    const filename = `${nanoid(24)}${extension}`;
    renameSync(path, filePath(kind, filename));
    this.published.push({ kind, filename });
    return filename;
  }
  commit<T>(write: () => T): T {
    const result = transaction(write);
    this.committed = true;
    flushRemovals();
    return result;
  }
  cleanup() {
    if (!this.committed) for (const file of this.published) rmSync(filePath(file.kind, file.filename), { force: true });
    rmSync(this.directory, { recursive: true, force: true });
  }
}

export function stageStoredFile(kind: FileKind, filename: string): Upload {
  const directory = mkdtempSync(join(UPLOAD_DIR, "request-"));
  try {
    const path = join(directory, "source");
    copyFileSync(filePath(kind, filename), path);
    return new Upload({ path, originalname: filename, size: statSync(path).size }, directory);
  } catch (error) { rmSync(directory, { recursive: true, force: true }); throw error; }
}

/** Authorization middleware runs before this allocates or accepts upload bytes. */
export function upload(field: keyof typeof limits, action: (upload: Upload, req: Request, res: Response) => void | Promise<void>): RequestHandler {
  return async (req, res) => {
    const directory = mkdtempSync(join(UPLOAD_DIR, "request-"));
    let session: Upload | undefined;
    try {
      const receive = multer({ dest: directory, limits: { fileSize: limits[field], files: 1, fields: 20, fieldSize: 1024 * 1024, parts: 21 },
        fileFilter: (_req, file, cb) => extensions[field].test(file.originalname)
          ? cb(null, true) : cb(new HttpError(400, `Unsupported ${field} file`)),
      }).single(field);
      await new Promise<void>((resolve, reject) => receive(req, res, (error) => error ? reject(error) : resolve()));
      if (!req.file || req.file.size === 0) throw new HttpError(400, "A non-empty file is required");
      session = new Upload(req.file, directory);
      await action(session, req, res);
    } finally {
      if (session) session.cleanup(); else rmSync(directory, { recursive: true, force: true });
    }
  };
}
