import { param } from "../http.js";
import { Router } from "express";
import multer from "multer";
import { nanoid } from "nanoid";
import { createReadStream, statSync, existsSync, unlinkSync } from "node:fs";
import { extname, join } from "node:path";
import { db, type CommentRow } from "../db.js";
import { authClip, requireAuth } from "../auth.js";
import { broadcast } from "../ws.js";
import { wireComment } from "../wire.js";
import { AUDIO_DIR } from "../storage.js";
import { cleanText, limitText } from "../text.js";

export const commentsRouter = Router({ mergeParams: true });

const audioUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, AUDIO_DIR),
    filename: (req, file, cb) => {
      const cid = param(req, "commentId") || nanoid(12);
      const e = extname(file.originalname).toLowerCase();
      const safeExt = /^\.(webm|ogg|m4a|mp4|mp3|wav)$/.test(e) ? e : ".webm";
      cb(null, `${cid}${safeExt}`);
    },
  }),
  limits: { fileSize: 50 * 1024 * 1024 }, // 50 MB
  fileFilter: (_req, file, cb) => {
    const ok =
      file.mimetype.startsWith("audio/") ||
      /\.(webm|ogg|m4a|mp4|mp3|wav)$/i.test(file.originalname);
    cb(null, ok);
  },
});

function audioMimeFromExt(name: string): string | null {
  const e = extname(name).toLowerCase();
  switch (e) {
    case ".webm": return "audio/webm";
    case ".ogg":  return "audio/ogg";
    case ".m4a":  return "audio/mp4";
    case ".mp4":  return "audio/mp4";
    case ".mp3":  return "audio/mpeg";
    case ".wav":  return "audio/wav";
    default: return null;
  }
}

commentsRouter.get("/:clipId/comments", authClip, requireAuth, (req, res) => {
  const rows = db
    .prepare("SELECT * FROM comments WHERE clip_id = ? ORDER BY created_at ASC")
    .all(req.clip!.id) as CommentRow[];
  res.json({ comments: rows.map(wireComment) });
});

commentsRouter.post("/:clipId/comments", authClip, requireAuth, (req, res) => {
  const { t, authorName, body, parentCommentId, drawing, hasAudio } = (req.body ?? {}) as {
    t?: number | null;
    authorName?: string;
    body?: string;
    parentCommentId?: string | null;
    drawing?: unknown;
    hasAudio?: boolean;
  };
  const trimmedBody = typeof body === "string" ? limitText(body.trim(), 5000) : "";
  // Voice-only comments are allowed: body can be empty if hasAudio=true.
  if (!trimmedBody && !hasAudio) {
    res.status(400).json({ error: "Body or audio required" });
    return;
  }
  const id = nanoid(12);
  const role = req.auth!.role;
  const name = cleanText(authorName, role === "owner" ? "Owner" : "Guest", 60);
  const ts = typeof t === "number" && Number.isFinite(t) && t >= 0 ? t : null;
  const parentId =
    typeof parentCommentId === "string" && parentCommentId
      ? (db.prepare("SELECT id FROM comments WHERE id = ? AND clip_id = ?").get(parentCommentId, req.clip!.id)
          ? parentCommentId
          : null)
      : null;
  const drawingJson = drawing ? JSON.stringify(drawing) : null;
  db.prepare(
    `INSERT INTO comments (id, clip_id, parent_comment_id, t_seconds, author_name, author_role, body, drawing_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(id, req.clip!.id, parentId, ts, name, role, trimmedBody, drawingJson);
  const row = db.prepare("SELECT * FROM comments WHERE id = ?").get(id) as CommentRow;
  const wire = wireComment(row);
  // Broadcast only AFTER audio is attached if hasAudio=true; otherwise broadcast now.
  if (!hasAudio) {
    broadcast(req.auth!.project.id, { type: "comment.created", comment: wire });
  }
  res.json({ comment: wire });
});

commentsRouter.patch("/:clipId/comments/:commentId", authClip, requireAuth, (req, res) => {
  const cid = param(req, "commentId");
  const row = db
    .prepare("SELECT * FROM comments WHERE id = ? AND clip_id = ?")
    .get(cid, req.clip!.id) as CommentRow | undefined;
  if (!row) {
    res.status(404).json({ error: "Not found" });
    return;
  }
  // Only the author or an owner can edit body/timestamp. Owners can also resolve/unresolve anyone's.
  const isAuthor = row.author_role === req.auth!.role; // same role, treated as same identity per-session
  const { body, t, resolved, drawing, statusTag } = (req.body ?? {}) as {
    body?: string;
    t?: number | null;
    resolved?: boolean;
    drawing?: unknown;
    statusTag?: "done" | "important" | null;
  };
  const sets: string[] = [];
  const vals: (string | number | null)[] = [];
  if (typeof body === "string" && body.trim() && (isAuthor || req.auth!.role === "owner")) {
    sets.push("body = ?");
    vals.push(limitText(body.trim(), 5000));
  }
  if ((typeof t === "number" || t === null) && (isAuthor || req.auth!.role === "owner")) {
    sets.push("t_seconds = ?");
    vals.push(t === null ? null : (Number.isFinite(t) && t >= 0 ? t : null));
  }
  if (typeof resolved === "boolean") {
    // Anyone in the project can resolve (lawn's behavior).
    sets.push("resolved = ?");
    vals.push(resolved ? 1 : 0);
  }
  if (statusTag === null || statusTag === "done" || statusTag === "important") {
    // Status tag is anyone-can-set, like resolved.
    sets.push("status_tag = ?");
    vals.push(statusTag);
  }
  if (drawing !== undefined && (isAuthor || req.auth!.role === "owner")) {
    sets.push("drawing_json = ?");
    vals.push(drawing ? JSON.stringify(drawing) : null);
  }
  if (sets.length === 0) {
    res.json({ comment: wireComment(row) });
    return;
  }
  sets.push("updated_at = datetime('now')");
  vals.push(cid);
  db.prepare(`UPDATE comments SET ${sets.join(", ")} WHERE id = ?`).run(...vals);
  const fresh = db.prepare("SELECT * FROM comments WHERE id = ?").get(cid) as CommentRow;
  const wire = wireComment(fresh);
  broadcast(req.auth!.project.id, { type: "comment.updated", comment: wire });
  res.json({ comment: wire });
});

commentsRouter.delete("/:clipId/comments/:commentId", authClip, requireAuth, (req, res) => {
  const cid = param(req, "commentId");
  const existing = db
    .prepare("SELECT * FROM comments WHERE id = ? AND clip_id = ?")
    .get(cid, req.clip!.id) as CommentRow | undefined;
  if (!existing) {
    res.status(404).json({ error: "Not found" });
    return;
  }
  // Only an owner OR same-role author can delete.
  if (req.auth!.role !== "owner" && existing.author_role !== req.auth!.role) {
    res.status(403).json({ error: "Not your comment" });
    return;
  }
  // Tidy up the audio file too.
  if (existing.audio_filename) {
    try {
      const p = join(AUDIO_DIR, existing.audio_filename);
      if (existsSync(p)) unlinkSync(p);
    } catch { /* best-effort */ }
  }
  db.prepare("DELETE FROM comments WHERE id = ?").run(cid);
  broadcast(req.auth!.project.id, { type: "comment.deleted", id: cid, clipId: req.clip!.id });
  res.json({ ok: true });
});

// -------------------- Voice notes --------------------

// Attach an audio recording to a freshly-created comment. The client first
// POSTs the comment (with hasAudio:true) to get an id, then PUTs the audio
// blob here. We broadcast the comment.created event AFTER the audio lands so
// other tabs receive a fully-realized voice note.
commentsRouter.post(
  "/:clipId/comments/:commentId/audio",
  authClip,
  requireAuth,
  audioUpload.single("audio"),
  (req, res) => {
    const cid = param(req, "commentId");
    const existing = db
      .prepare("SELECT * FROM comments WHERE id = ? AND clip_id = ?")
      .get(cid, req.clip!.id) as CommentRow | undefined;
    if (!existing) {
      res.status(404).json({ error: "Comment not found" });
      return;
    }
    if (req.auth!.role !== "owner" && existing.author_role !== req.auth!.role) {
      res.status(403).json({ error: "Not your comment" });
      return;
    }
    const file = req.file;
    if (!file) {
      res.status(400).json({ error: "No file" });
      return;
    }
    const duration =
      req.body?.durationSeconds && Number.isFinite(Number(req.body.durationSeconds))
        ? Number(req.body.durationSeconds)
        : null;
    // Peaks come in as a JSON array string of floats 0..1 sampled by the client.
    let peaksJson: string | null = null;
    if (typeof req.body?.peaks === "string" && req.body.peaks.length > 0) {
      try {
        const parsed = JSON.parse(req.body.peaks);
        if (Array.isArray(parsed)) {
          // Clamp to a sane size and round to 3 decimals to keep the row small.
          const truncated = parsed.slice(0, 400).map((n: unknown) => {
            const v = typeof n === "number" && Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 0;
            return Math.round(v * 1000) / 1000;
          });
          peaksJson = JSON.stringify(truncated);
        }
      } catch { /* ignore malformed peaks */ }
    }
    const mime = file.mimetype.startsWith("audio/")
      ? file.mimetype
      : (audioMimeFromExt(file.filename) ?? "audio/webm");

    // Optional auto-transcript (flask's "Just Talk"). Stored only when sent.
    let transcript: string | null = null;
    if (typeof req.body?.transcript === "string") {
      const cleaned = limitText(req.body.transcript.trim(), 5000);
      if (cleaned) transcript = cleaned;
    }

    db.prepare(
      `UPDATE comments SET
         audio_filename = ?,
         audio_mime = ?,
         audio_size = ?,
         audio_duration_seconds = ?,
         audio_peaks_json = ?,
         transcript = COALESCE(?, transcript),
         updated_at = datetime('now')
       WHERE id = ?`,
    ).run(file.filename, mime, file.size, duration, peaksJson, transcript, cid);

    const fresh = db.prepare("SELECT * FROM comments WHERE id = ?").get(cid) as CommentRow;
    const wire = wireComment(fresh);
    // First time this comment is broadcast iff it was created with hasAudio.
    broadcast(req.auth!.project.id, { type: "comment.created", comment: wire });
    res.json({ comment: wire });
  },
);

// Stream the audio bytes for a comment. Range-supported for scrubbing.
commentsRouter.get("/:clipId/comments/:commentId/audio", authClip, requireAuth, (req, res) => {
  const cid = param(req, "commentId");
  const row = db
    .prepare("SELECT * FROM comments WHERE id = ? AND clip_id = ?")
    .get(cid, req.clip!.id) as CommentRow | undefined;
  if (!row || !row.audio_filename) {
    res.status(404).json({ error: "No audio" });
    return;
  }
  const filePath = join(AUDIO_DIR, row.audio_filename);
  if (!existsSync(filePath)) {
    res.status(404).json({ error: "File missing" });
    return;
  }
  const stat = statSync(filePath);
  const total = stat.size;
  const mime = row.audio_mime ?? audioMimeFromExt(row.audio_filename) ?? "audio/webm";
  const range = req.headers.range;
  if (range) {
    const m = /bytes=(\d*)-(\d*)/.exec(range);
    if (m) {
      const start = m[1] ? parseInt(m[1], 10) : 0;
      const end = m[2] ? parseInt(m[2], 10) : total - 1;
      const chunkSize = end - start + 1;
      res.writeHead(206, {
        "Content-Range": `bytes ${start}-${end}/${total}`,
        "Accept-Ranges": "bytes",
        "Content-Length": String(chunkSize),
        "Content-Type": mime,
      });
      createReadStream(filePath, { start, end }).pipe(res);
      return;
    }
  }
  res.setHeader("Accept-Ranges", "bytes");
  res.setHeader("Content-Length", String(total));
  res.setHeader("Content-Type", mime);
  createReadStream(filePath).pipe(res);
});
