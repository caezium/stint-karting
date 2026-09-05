import { param } from "../http.js";
import { Router } from "express";
import { nanoid } from "nanoid";
import { db, type LapRow, type ChapterRow, type ClipRow } from "../db.js";
import { authClip, requireAuth, requireOwner } from "../auth.js";
import { broadcast } from "../ws.js";
import { wireLaps, wireChapter } from "../wire.js";
import { listLaps, redetectLaps, markLap, deleteLap } from "../lap-store.js";
import { number } from "../validation.js";
import { cleanText } from "../text.js";

export const lapsRouter = Router({ mergeParams: true });

function listChapters(clipId: string): ChapterRow[] {
  return db
    .prepare("SELECT * FROM chapters WHERE clip_id = ? ORDER BY start_t ASC")
    .all(clipId) as ChapterRow[];
}

function pushLaps(clip: ClipRow) {
  broadcast(clip.project_id, {
    type: "laps.changed",
    clipId: clip.id,
    laps: wireLaps(listLaps(clip.id)),
  });
}

function pushChapters(clip: ClipRow) {
  broadcast(clip.project_id, {
    type: "chapters.changed",
    clipId: clip.id,
    chapters: listChapters(clip.id).map(wireChapter),
  });
}

// ---- Laps ------------------------------------------------------------------

lapsRouter.get("/:id/laps", authClip, requireAuth, (req, res) => {
  if (!req.clip) {
    res.status(404).json({ error: "Clip not found" });
    return;
  }
  res.json({ laps: wireLaps(listLaps(req.clip.id)) });
});

/** Re-derive laps from the attached telemetry, discarding previous auto laps. */
lapsRouter.post("/:id/laps/detect", authClip, requireAuth, requireOwner, (req, res) => {
  const clip = req.clip!;
  if (!clip.data_filename) {
    res.status(422).json({ error: "No telemetry attached to this clip." });
    return;
  }
  const n = redetectLaps(clip);
  pushLaps(clip);
  res.json({ laps: wireLaps(listLaps(clip.id)), detected: n });
});

/**
 * Mark a lap boundary at a video time. This closes whatever lap was open before
 * that point and opens a new one — the Ctrl+L / press-per-lap flow.
 */
lapsRouter.post("/:id/laps", authClip, requireAuth, requireOwner, (req, res) => {
  const clip = req.clip!;
  const { t } = (req.body ?? {}) as { t?: number };
  if (typeof t !== "number" || !Number.isFinite(t) || t < 0) {
    res.status(400).json({ error: "A numeric video time `t` is required." });
    return;
  }
  markLap(clip, t);
  pushLaps(clip);
  res.status(201).json({ laps: wireLaps(listLaps(clip.id)) });
});

lapsRouter.delete("/:id/laps/:lapId", authClip, requireAuth, requireOwner, (req, res) => {
  const clip = req.clip!;
  deleteLap(clip.id, param(req, "lapId"));
  pushLaps(clip);
  res.json({ laps: wireLaps(listLaps(clip.id)) });
});

lapsRouter.delete("/:id/laps", authClip, requireAuth, requireOwner, (req, res) => {
  const clip = req.clip!;
  db.prepare("DELETE FROM laps WHERE clip_id = ?").run(clip.id);
  pushLaps(clip);
  res.json({ laps: [] });
});

// ---- Chapters --------------------------------------------------------------

lapsRouter.get("/:id/chapters", authClip, requireAuth, (req, res) => {
  if (!req.clip) {
    res.status(404).json({ error: "Clip not found" });
    return;
  }
  res.json({ chapters: listChapters(req.clip.id).map(wireChapter) });
});

lapsRouter.post("/:id/chapters", authClip, requireAuth, requireOwner, (req, res) => {
  const clip = req.clip!;
  const { title, startT, endT } = (req.body ?? {}) as {
    title?: string;
    startT?: number;
    endT?: number;
  };
  const name = cleanText(title, "", 120);
  if (!name) {
    res.status(400).json({ error: "A chapter needs a title." });
    return;
  }
  if (
    typeof startT !== "number" || !Number.isFinite(startT) || startT < 0 ||
    typeof endT !== "number" || !Number.isFinite(endT) || endT <= startT
  ) {
    res.status(400).json({ error: "A chapter needs startT and a later endT." });
    return;
  }
  const id = nanoid(12);
  db.prepare(
    "INSERT INTO chapters (id, clip_id, title, start_t, end_t) VALUES (?, ?, ?, ?, ?)",
  ).run(id, clip.id, name, startT, endT);
  pushChapters(clip);
  res.status(201).json({ chapters: listChapters(clip.id).map(wireChapter) });
});

lapsRouter.patch("/:id/chapters/:chapterId", authClip, requireAuth, requireOwner, (req, res) => {
  const clip = req.clip!;
  const row = db
    .prepare("SELECT * FROM chapters WHERE id = ? AND clip_id = ?")
    .get(param(req, "chapterId"), clip.id) as ChapterRow | undefined;
  if (!row) {
    res.status(404).json({ error: "Chapter not found" });
    return;
  }
  const { title, startT, endT } = (req.body ?? {}) as {
    title?: string;
    startT?: number;
    endT?: number;
  };
  const sets: string[] = [];
  const vals: (string | number)[] = [];
  if (typeof title === "string") {
    const name = cleanText(title, "", 120);
    if (!name) {
      res.status(400).json({ error: "A chapter needs a title." });
      return;
    }
    sets.push("title = ?");
    vals.push(name);
  }
  const nextStart = startT === undefined ? row.start_t : number(startT, "Chapter start");
  const nextEnd = endT === undefined ? row.end_t : number(endT, "Chapter end");
  if (nextEnd <= nextStart) {
    res.status(400).json({ error: "A chapter's end must come after its start." });
    return;
  }
  if (nextStart !== row.start_t) { sets.push("start_t = ?"); vals.push(nextStart); }
  if (nextEnd !== row.end_t) { sets.push("end_t = ?"); vals.push(nextEnd); }
  if (sets.length > 0) {
    vals.push(row.id);
    db.prepare(`UPDATE chapters SET ${sets.join(", ")} WHERE id = ?`).run(...vals);
  }
  pushChapters(clip);
  res.json({ chapters: listChapters(clip.id).map(wireChapter) });
});

lapsRouter.delete("/:id/chapters/:chapterId", authClip, requireAuth, requireOwner, (req, res) => {
  const clip = req.clip!;
  const info = db
    .prepare("DELETE FROM chapters WHERE id = ? AND clip_id = ?")
    .run(param(req, "chapterId"), clip.id);
  if (info.changes === 0) {
    res.status(404).json({ error: "Chapter not found" });
    return;
  }
  pushChapters(clip);
  res.json({ chapters: listChapters(clip.id).map(wireChapter) });
});
