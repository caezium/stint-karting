import { param } from "../http.js";
/**
 * Laps + chapters.
 *
 * Laps come from three places, mirroring how people actually get them:
 *   1. The logger — derived from the telemetry `Lap` counter at upload time
 *      (see `redetectLaps`, called from the telemetry upload route).
 *   2. By hand — POST a start time; we close the previous open lap at that
 *      point, which is the Ctrl+L "press it every time you cross the line"
 *      workflow.
 *   3. Re-detect — POST /detect wipes the telemetry-sourced laps and rebuilds
 *      them from the CSV on file, for when a sync or a re-upload changed things.
 *
 * Manual laps are stored in data time like every other lap, so the caller hands
 * us a video time and we subtract the clip's sync offset before writing.
 *
 * Chapters are plain named ranges over video time. Owner-only, because they're
 * structure rather than feedback — guests comment, they don't re-cut the video.
 */

import { Router } from "express";
import { nanoid } from "nanoid";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { db, type LapRow, type ChapterRow, type ClipRow } from "../db.js";
import { authClip, requireAuth, requireOwner } from "../auth.js";
import { broadcast } from "../ws.js";
import { wireLaps, wireChapter } from "../wire.js";
import { TELEMETRY_DIR } from "../storage.js";
import { parseTelemetryCsv } from "../telemetry.js";
import { derivedLapsFromCounter, plausibleLaps } from "../laps.js";
import { cleanText } from "../text.js";

export const lapsRouter = Router({ mergeParams: true });

function listLaps(clipId: string): LapRow[] {
  return db
    .prepare("SELECT * FROM laps WHERE clip_id = ? ORDER BY start_t ASC")
    .all(clipId) as LapRow[];
}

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

/**
 * Rebuild the telemetry-sourced laps for a clip from its CSV on disk.
 * Manual laps are left alone. Returns the number of laps written.
 *
 * Exported because the telemetry upload route calls it directly — uploading a
 * CSV should populate the lap list without a second round trip.
 */
export function redetectLaps(clip: ClipRow): number {
  db.prepare("DELETE FROM laps WHERE clip_id = ? AND source = 'telemetry'").run(clip.id);
  if (!clip.data_filename) return 0;
  const path = join(TELEMETRY_DIR, clip.data_filename);
  if (!existsSync(path)) return 0;
  // Only text CSVs are parseable here; an unconverted .xrk has no lap column
  // we can read without the Python bridge.
  if (clip.data_format === "aim_xrk_unconverted") return 0;

  let parsed;
  try {
    parsed = parseTelemetryCsv(readFileSync(path, "utf8"));
  } catch {
    return 0;
  }
  const lapCol = parsed.series.lap;
  if (!lapCol) return 0;

  const laps = plausibleLaps(derivedLapsFromCounter(parsed.t, lapCol));
  const insert = db.prepare(
    "INSERT INTO laps (id, clip_id, lap_number, start_t, end_t, source) VALUES (?, ?, ?, ?, ?, 'telemetry')",
  );
  for (const l of laps) {
    insert.run(nanoid(12), clip.id, l.lapNumber, l.startT, l.endT);
  }
  // Normalise to 1..n in start order. AIM counters start at 0, other loggers at
  // 1, and hand-marked laps land in between — renumbering here means the list
  // reads the same however the laps got there, and there's never a "Lap 0".
  renumber(clip.id);
  return laps.length;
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
  if (n === 0) {
    res.status(422).json({
      error: "No lap counter in this telemetry. Mark laps by hand with L instead.",
      laps: [],
    });
    return;
  }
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
  // Video time -> data time. With no telemetry the offset is 0.
  const startT = t - clip.data_sync_offset_seconds;

  const existing = listLaps(clip.id);
  if (existing.some((l) => Math.abs(l.start_t - startT) < 0.25)) {
    res.status(409).json({ error: "There's already a lap marked here." });
    return;
  }

  // Close the lap immediately preceding this point, and inherit its end so the
  // new lap fills the gap up to whatever came next.
  const before = existing.filter((l) => l.start_t < startT).pop();
  const after = existing.find((l) => l.start_t > startT);
  const newEnd = after ? after.start_t : before?.end_t ?? null;
  if (before) {
    db.prepare("UPDATE laps SET end_t = ? WHERE id = ?").run(startT, before.id);
  }

  // Number it one past the preceding lap so hand-marked laps read in order.
  const lapNumber = before ? before.lap_number + 1 : 1;
  db.prepare(
    "INSERT INTO laps (id, clip_id, lap_number, start_t, end_t, source) VALUES (?, ?, ?, ?, ?, 'manual')",
  ).run(nanoid(12), clip.id, lapNumber, startT, newEnd);

  // Hand-marked laps land between auto ones, so renumber the whole set to keep
  // the list monotonic rather than showing two "Lap 4"s.
  renumber(clip.id);
  pushLaps(clip);
  res.status(201).json({ laps: wireLaps(listLaps(clip.id)) });
});

lapsRouter.delete("/:id/laps/:lapId", authClip, requireAuth, requireOwner, (req, res) => {
  const clip = req.clip!;
  const lap = db
    .prepare("SELECT * FROM laps WHERE id = ? AND clip_id = ?")
    .get(param(req, "lapId"), clip.id) as LapRow | undefined;
  if (!lap) {
    res.status(404).json({ error: "Lap not found" });
    return;
  }
  // Deleting a lap merges it into the one before it — the previous lap now runs
  // through to where this one ended.
  const before = listLaps(clip.id).filter((l) => l.start_t < lap.start_t).pop();
  if (before) {
    db.prepare("UPDATE laps SET end_t = ? WHERE id = ?").run(lap.end_t, before.id);
  }
  db.prepare("DELETE FROM laps WHERE id = ?").run(lap.id);
  renumber(clip.id);
  pushLaps(clip);
  res.json({ laps: wireLaps(listLaps(clip.id)) });
});

lapsRouter.delete("/:id/laps", authClip, requireAuth, requireOwner, (req, res) => {
  const clip = req.clip!;
  db.prepare("DELETE FROM laps WHERE clip_id = ?").run(clip.id);
  pushLaps(clip);
  res.json({ laps: [] });
});

/** Keep lap_number a 1..n run in start order. */
function renumber(clipId: string) {
  const rows = listLaps(clipId);
  const upd = db.prepare("UPDATE laps SET lap_number = ? WHERE id = ?");
  rows.forEach((r, i) => {
    if (r.lap_number !== i + 1) upd.run(i + 1, r.id);
  });
}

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
  const nextStart = typeof startT === "number" && Number.isFinite(startT) ? startT : row.start_t;
  const nextEnd = typeof endT === "number" && Number.isFinite(endT) ? endT : row.end_t;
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
