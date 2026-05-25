import { Router } from "express";
import { nanoid } from "nanoid";
import { db, type CommentRow } from "../db.js";
import { authClip, requireAuth, requireOwner } from "../auth.js";
import { broadcast } from "../ws.js";
import { wireComment } from "../wire.js";

export const commentsRouter = Router({ mergeParams: true });

commentsRouter.get("/:clipId/comments", authClip, requireAuth, (req, res) => {
  const rows = db
    .prepare("SELECT * FROM comments WHERE clip_id = ? ORDER BY created_at ASC")
    .all(req.clip!.id) as CommentRow[];
  res.json({ comments: rows.map(wireComment) });
});

commentsRouter.post("/:clipId/comments", authClip, requireAuth, (req, res) => {
  const { t, authorName, body, parentCommentId, drawing } = (req.body ?? {}) as {
    t?: number | null;
    authorName?: string;
    body?: string;
    parentCommentId?: string | null;
    drawing?: unknown;
  };
  if (!body || typeof body !== "string" || !body.trim()) {
    res.status(400).json({ error: "Body required" });
    return;
  }
  const id = nanoid(12);
  const role = req.auth!.role;
  const name = (authorName ?? "").trim().slice(0, 60) || (role === "owner" ? "Owner" : "Guest");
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
  ).run(id, req.clip!.id, parentId, ts, name, role, body.trim(), drawingJson);
  const row = db.prepare("SELECT * FROM comments WHERE id = ?").get(id) as CommentRow;
  const wire = wireComment(row);
  broadcast(req.auth!.project.id, { type: "comment.created", comment: wire });
  res.json({ comment: wire });
});

commentsRouter.patch("/:clipId/comments/:commentId", authClip, requireAuth, (req, res) => {
  const cid = req.params.commentId!;
  const row = db
    .prepare("SELECT * FROM comments WHERE id = ? AND clip_id = ?")
    .get(cid, req.clip!.id) as CommentRow | undefined;
  if (!row) {
    res.status(404).json({ error: "Not found" });
    return;
  }
  // Only the author or an owner can edit body/timestamp. Owners can also resolve/unresolve anyone's.
  const isAuthor = row.author_role === req.auth!.role; // same role, treated as same identity per-session
  const { body, t, resolved, drawing } = (req.body ?? {}) as {
    body?: string;
    t?: number | null;
    resolved?: boolean;
    drawing?: unknown;
  };
  const sets: string[] = [];
  const vals: (string | number | null)[] = [];
  if (typeof body === "string" && body.trim() && (isAuthor || req.auth!.role === "owner")) {
    sets.push("body = ?");
    vals.push(body.trim());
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
  const cid = req.params.commentId!;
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
  db.prepare("DELETE FROM comments WHERE id = ?").run(cid);
  broadcast(req.auth!.project.id, { type: "comment.deleted", id: cid, clipId: req.clip!.id });
  res.json({ ok: true });
});
