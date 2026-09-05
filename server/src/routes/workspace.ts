import { Router } from "express";
import type { ClipWorkspace } from "@stint/shared";
import { authClip, requireAuth } from "../auth.js";
import { db, type CommentRow, type ChapterRow } from "../db.js";
import { listLaps } from "../lap-store.js";
import { wireClip, wireComment, wireProject, wireLaps, wireChapter } from "../wire.js";

export const workspaceRouter = Router();
workspaceRouter.get("/:id/workspace", authClip, requireAuth, (req, res) => {
  const clip = req.clip!, auth = req.auth!;
  // Synchronous SQLite reads form a consistent view between mutations. One
  // request also lets reconnects catch up before rendering a partial workspace.
  const workspace: ClipWorkspace = {
    clip: wireClip(clip), project: wireProject(auth.project, auth.role), role: auth.role, actorId: auth.actorId,
    comments: (db.prepare("SELECT * FROM comments WHERE clip_id = ? ORDER BY created_at, rowid").all(clip.id) as CommentRow[]).map(wireComment),
    laps: wireLaps(listLaps(clip.id)),
    chapters: (db.prepare("SELECT * FROM chapters WHERE clip_id = ? ORDER BY start_t").all(clip.id) as ChapterRow[]).map(wireChapter),
  };
  res.json(workspace);
});
