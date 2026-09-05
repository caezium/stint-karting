import { Router, type Request } from "express";
import { nanoid } from "nanoid";
import { extname } from "node:path";
import { db, transaction, type CommentRow } from "../db.js";
import { authClip, requireAuth, canEditComment, getClipById } from "../auth.js";
import { broadcast } from "../ws.js";
import { wireComment } from "../wire.js";
import { upload, type Upload, queueRemoval, flushRemovals, commentThread } from "../files.js";
import { streamMedia } from "../media.js";
import { cleanText, limitText } from "../text.js";
import { HttpError, param } from "../http.js";
import { object, number, drawing } from "../validation.js";

export const commentsRouter = Router({ mergeParams: true });
function findComment(req: Request): CommentRow {
  const row = db.prepare("SELECT * FROM comments WHERE id = ? AND clip_id = ?").get(param(req, "commentId"), req.clip!.id) as CommentRow | undefined;
  if (!row) throw new HttpError(404, "Comment not found");
  return row;
}
function editable(req: Request): CommentRow {
  const row = findComment(req);
  if (!canEditComment(req.auth!, row)) throw new HttpError(403, "Not your comment");
  return row;
}
function audioFields(session: Upload, body: Record<string, unknown>) {
  const duration = number(Number(body.durationSeconds), "Audio duration", 0.001, 3600);
  let peaks: unknown = [];
  if (typeof body.peaks === "string") {
    try { peaks = JSON.parse(body.peaks); } catch { throw new HttpError(400, "Invalid audio peaks"); }
  }
  if (!Array.isArray(peaks) || peaks.length > 400 || peaks.some((v) => typeof v !== "number" || !Number.isFinite(v) || v < 0 || v > 1)) throw new HttpError(400, "Invalid audio peaks");
  const ext = extname(session.file.originalname).toLowerCase();
  const mime = ({ ".webm": "audio/webm", ".ogg": "audio/ogg", ".m4a": "audio/mp4", ".mp4": "audio/mp4", ".mp3": "audio/mpeg", ".wav": "audio/wav" } as Record<string, string>)[ext]!;
  return { filename: session.publish("audio"), mime, size: session.file.size, duration, peaks: JSON.stringify(peaks), transcript: cleanText(body.transcript, "", 5000) || null };
}
function attachAudio(id: string, audio: ReturnType<typeof audioFields>) {
  db.prepare(`UPDATE comments SET audio_filename = ?, audio_mime = ?, audio_size = ?, audio_duration_seconds = ?, audio_peaks_json = ?, transcript = ?, updated_at = datetime('now') WHERE id = ?`)
    .run(audio.filename, audio.mime, audio.size, audio.duration, audio.peaks, audio.transcript, id);
}
function createComment(req: Request, session?: Upload) {
  const body = object(req.body ?? {});
  const content = typeof body.body === "string" ? limitText(body.body.trim(), 5000) : "";
  if (!content && !session) throw new HttpError(400, "Text or an audio recording is required");
  if (!getClipById(req.clip!.id)) throw new HttpError(404, "Clip was deleted during upload");
  const timestamp = body.t == null ? null : number(body.t, "Comment time");
  let parent: string | null = null;
  if (body.parentCommentId != null) {
    if (typeof body.parentCommentId !== "string") throw new HttpError(400, "Invalid parent comment");
    const row = db.prepare("SELECT * FROM comments WHERE id = ? AND clip_id = ?").get(body.parentCommentId, req.clip!.id) as CommentRow | undefined;
    if (!row || row.parent_comment_id) throw new HttpError(400, "Reply to an existing top-level comment in this clip");
    parent = row.id;
  }
  const drawingJson = drawing(body.drawing);
  const audio = session ? audioFields(session, body) : null;
  const id = nanoid(12);
  const write = () => {
    db.prepare(`INSERT INTO comments (id, clip_id, parent_comment_id, t_seconds, author_name, author_role, author_id, body, drawing_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(id, req.clip!.id, parent, timestamp, cleanText(body.authorName, req.auth!.role === "owner" ? "Owner" : "Guest", 60), req.auth!.role, req.auth!.actorId, content, drawingJson);
    if (audio) attachAudio(id, audio);
  };
  if (session) session.commit(write); else transaction(write);
  const row = db.prepare("SELECT * FROM comments WHERE id = ?").get(id) as CommentRow;
  const comment = wireComment(row);
  broadcast(req.auth!.project.id, { type: "comment.created", comment });
  return comment;
}

commentsRouter.get("/:clipId/comments", authClip, requireAuth, (req, res) => {
  const rows = db.prepare("SELECT * FROM comments WHERE clip_id = ? ORDER BY created_at, rowid").all(req.clip!.id) as CommentRow[];
  res.json({ comments: rows.map(wireComment) });
});
const createVoice = upload("audio", (session, req, res) => {
  const form = object(req.body);
  if (typeof form.comment !== "string") throw new HttpError(400, "Comment metadata is required");
  let metadata: unknown;
  try { metadata = JSON.parse(form.comment); } catch { throw new HttpError(400, "Invalid comment metadata"); }
  req.body = { ...object(metadata), durationSeconds: form.durationSeconds, peaks: form.peaks, transcript: form.transcript };
  res.status(201).json({ comment: createComment(req, session) });
});
commentsRouter.post("/:clipId/comments", authClip, requireAuth, (req, res, next) => {
  if (req.is("multipart/form-data")) return createVoice(req, res, next);
  res.status(201).json({ comment: createComment(req) });
});
commentsRouter.patch("/:clipId/comments/:commentId", authClip, requireAuth, (req, res) => {
  const row = findComment(req);
  const patch = object(req.body);
  if (["body", "t", "drawing"].some((key) => key in patch) && !canEditComment(req.auth!, row)) throw new HttpError(403, "Not your comment");
  const sets: string[] = [];
  const values: (string | number | null)[] = [];
  const set = (column: string, value: string | number | null) => { sets.push(`${column} = ?`); values.push(value); };
  if ("body" in patch) {
    if (typeof patch.body !== "string" || (!patch.body.trim() && !row.audio_filename)) throw new HttpError(400, "Comment text is required");
    set("body", limitText(patch.body.trim(), 5000));
  }
  if ("t" in patch) set("t_seconds", patch.t === null ? null : number(patch.t, "Comment time"));
  if ("drawing" in patch) set("drawing_json", drawing(patch.drawing));
  if ("resolved" in patch) {
    if (typeof patch.resolved !== "boolean") throw new HttpError(400, "Resolved must be a boolean");
    set("resolved", patch.resolved ? 1 : 0);
  }
  if ("statusTag" in patch) {
    if (patch.statusTag !== null && patch.statusTag !== "done" && patch.statusTag !== "important") throw new HttpError(400, "Invalid status tag");
    set("status_tag", patch.statusTag);
  }
  if (sets.length) db.prepare(`UPDATE comments SET ${sets.join(", ")}, updated_at = datetime('now') WHERE id = ?`).run(...values, row.id);
  const comment = wireComment(findComment(req));
  broadcast(req.auth!.project.id, { type: "comment.updated", comment });
  res.json({ comment });
});
commentsRouter.delete("/:clipId/comments/:commentId", authClip, requireAuth, (req, res) => {
  const row = editable(req);
  const thread = commentThread(row.id);
  transaction(() => {
    queueRemoval(thread.flatMap((c) => c.audio_filename ? [{ kind: "audio" as const, filename: c.audio_filename }] : []));
    db.prepare("DELETE FROM comments WHERE id = ?").run(row.id);
  });
  flushRemovals();
  for (const comment of thread) broadcast(req.auth!.project.id, { type: "comment.deleted", id: comment.id, clipId: req.clip!.id });
  res.json({ ok: true, deletedIds: thread.map((c) => c.id) });
});
commentsRouter.post("/:clipId/comments/:commentId/audio", authClip, requireAuth,
  (req, _res, next) => { editable(req); next(); },
  upload("audio", (session, req, res) => {
    // Recheck after receiving bytes: the comment may have been deleted meanwhile.
    const row = editable(req);
    const audio = audioFields(session, object(req.body));
    session.commit(() => {
      attachAudio(row.id, audio);
      if (row.audio_filename) queueRemoval([{ kind: "audio", filename: row.audio_filename }]);
    });
    const comment = wireComment(findComment(req));
    broadcast(req.auth!.project.id, { type: "comment.updated", comment });
    res.json({ comment });
  }),
);
commentsRouter.get("/:clipId/comments/:commentId/audio", authClip, requireAuth, (req, res) => {
  const row = findComment(req);
  streamMedia(req, res, "audio", row.audio_filename, row.audio_mime ?? "audio/webm");
});
