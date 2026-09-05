import { Router, type Request, type Response } from "express";
import { nanoid } from "nanoid";
import { readFileSync, statSync } from "node:fs";
import { extname, join } from "node:path";
import { db, transaction, type ClipRow, type LapRow } from "../db.js";
import { authProject, authClip, getClipById, requireAuth, requireOwner } from "../auth.js";
import { upload, stageStoredFile, type Upload, clipFiles, telemetryFiles, queueRemoval, flushRemovals } from "../files.js";
import { streamMedia } from "../media.js";
import { broadcast } from "../ws.js";
import { wireClip, wireLaps } from "../wire.js";
import { replaceDetectedLaps, removeTelemetryLaps } from "../lap-store.js";
import { cleanText } from "../text.js";
import { object, number, text } from "../validation.js";
import { HttpError } from "../http.js";
import { parseTelemetryCsv, summariseChannels } from "@stint/shared/telemetry";
import { convertXrk, isXrkExtension } from "../xrk.js";
import { probeVideo } from "../probe.js";

export const clipsRouter = Router({ mergeParams: true });
export const clipMediaRouter = Router({ mergeParams: true });
function currentClip(req: Request): ClipRow {
  const clip = getClipById(req.clip!.id);
  if (!clip) throw new HttpError(404, "Clip was deleted during upload");
  return clip;
}
function pushClip(clip: ClipRow) {
  const wire = wireClip(clip);
  broadcast(clip.project_id, { type: "clip.updated", clip: wire });
  return wire;
}
function pushLaps(clip: ClipRow) {
  const laps = wireLaps(db.prepare("SELECT * FROM laps WHERE clip_id = ? ORDER BY start_t").all(clip.id) as LapRow[]);
  broadcast(clip.project_id, { type: "laps.changed", clipId: clip.id, laps });
  return laps;
}
clipsRouter.get("/", authProject, requireAuth, (req, res) => {
  const rows = db.prepare("SELECT * FROM clips WHERE project_id = ? ORDER BY sort_order, created_at").all(req.auth!.project.id) as ClipRow[];
  res.json({ clips: rows.map(wireClip) });
});
clipsRouter.post("/", authProject, requireOwner, (req, res) => {
  const importKey = req.get("Idempotency-Key");
  if (importKey && !/^[\w-]{24}$/.test(importKey)) throw new HttpError(400, "Invalid creation key");
  const existing = importKey ? getClipById(importKey) : null;
  if (existing) {
    if (existing.project_id !== req.auth!.project.id) throw new HttpError(409, "Creation key belongs to another project");
    res.json({ clip: wireClip(existing) }); return;
  }
  const id = importKey ?? nanoid(12);
  const name = cleanText(req.body?.name, "Untitled clip", 200);
  const { next } = db.prepare("SELECT COALESCE(MAX(sort_order), 0) + 1 AS next FROM clips WHERE project_id = ?").get(req.auth!.project.id) as { next: number };
  db.prepare("INSERT INTO clips (id, project_id, name, sort_order) VALUES (?, ?, ?, ?)").run(id, req.auth!.project.id, name, next);
  const clip = wireClip(getClipById(id)!);
  broadcast(req.auth!.project.id, { type: "clip.created", clip });
  res.status(201).json({ clip });
});
clipMediaRouter.get("/:id", authClip, requireAuth, (req, res) => res.json({ clip: wireClip(req.clip!) }));
clipMediaRouter.patch("/:id", authClip, requireOwner, (req, res) => {
  const body = object(req.body);
  const sets: string[] = [];
  const values: (string | number)[] = [];
  if ("name" in body) { sets.push("name = ?"); values.push(text(body.name, "Clip name", 200)); }
  if ("workflowStatus" in body) {
    if (body.workflowStatus !== "review" && body.workflowStatus !== "rework" && body.workflowStatus !== "done") throw new HttpError(400, "Invalid workflow status");
    sets.push("workflow_status = ?"); values.push(body.workflowStatus);
  }
  if ("sortOrder" in body) { sets.push("sort_order = ?"); values.push(number(body.sortOrder, "Sort order")); }
  if (sets.length) db.prepare(`UPDATE clips SET ${sets.join(", ")} WHERE id = ?`).run(...values, req.clip!.id);
  res.json({ clip: pushClip(currentClip(req)) });
});
clipMediaRouter.delete("/:id", authClip, requireOwner, (req, res) => {
  const clip = req.clip!;
  transaction(() => { queueRemoval(clipFiles(clip)); db.prepare("DELETE FROM clips WHERE id = ?").run(clip.id); });
  flushRemovals();
  broadcast(clip.project_id, { type: "clip.deleted", id: clip.id });
  res.json({ ok: true });
});
clipMediaRouter.post("/:id/video", authClip, requireOwner, upload("video", async (session, req, res) => {
  const fallback = req.body?.durationSeconds === undefined ? null : number(Number(req.body.durationSeconds), "Video duration", 0.001);
  const metadata = await probeVideo(session.file.path, fallback);
  const clip = currentClip(req);
  const filename = session.publish("video");
  const extension = extname(session.file.originalname).toLowerCase();
  const mime = extension === ".webm" ? "video/webm" : extension === ".mov" ? "video/quicktime" : extension === ".mkv" ? "video/x-matroska" : "video/mp4";
  session.commit(() => {
    db.prepare(`UPDATE clips SET video_filename = ?, video_mime = ?, video_size = ?, video_duration_seconds = ?, video_fps_num = ?, video_fps_den = ?, video_width = ?, video_height = ? WHERE id = ?`)
      .run(filename, mime, session.file.size, metadata.duration, metadata.fpsNum, metadata.fpsDen, metadata.width, metadata.height, clip.id);
    if (clip.video_filename) queueRemoval([{ kind: "video", filename: clip.video_filename }]);
  });
  res.json({ ok: true, clip: pushClip(currentClip(req)) });
}));
async function ingestData(session: Upload, req: Request, res: Response) {
  let csv = session.file.path;
  const binary = isXrkExtension(session.file.originalname);
  if (binary) {
    csv = join(session.directory, "converted.csv");
    const conversion = await convertXrk(session.file.path, csv);
    if (!conversion.ok) {
      const clip = currentClip(req);
      // A failed replacement leaves the previous working attachment untouched.
      if (clip.data_filename) throw new HttpError(422, conversion.error);
      const filename = session.publish("telemetry");
      session.commit(() => db.prepare(`UPDATE clips SET data_filename = ?, data_source_filename = ?, data_mime = 'application/octet-stream', data_size = ?, data_format = 'aim_xrk_unconverted' WHERE id = ?`).run(filename, filename, session.file.size, clip.id));
      res.status(422).json({ error: conversion.error, clip: pushClip(currentClip(req)), docs: "The original logger file is saved. Configure STINT_XRK_PYTHON with libxrk, then use Convert again, or upload a CSV export." });
      return;
    }
  }
  let parsed;
  try { parsed = parseTelemetryCsv(readFileSync(csv, "utf8")); } catch (error) { throw new HttpError(400, error instanceof Error ? error.message : "Invalid telemetry CSV"); }
  if (parsed.rowCount === 0 || parsed.channels.length === 0) throw new HttpError(400, "No telemetry rows and recognized channels found");
  const clip = currentClip(req);
  const size = statSync(csv).size;
  const filename = session.publish("telemetry", csv, binary ? ".csv" : extname(session.file.originalname).toLowerCase());
  const source = binary ? session.publish("telemetry") : null;
  const detected = session.commit(() => {
    db.prepare(`UPDATE clips SET data_filename = ?, data_source_filename = ?, data_mime = 'text/csv', data_size = ?, data_format = ?, data_row_count = ?, data_duration_seconds = ?, data_channels_json = ? WHERE id = ?`)
      .run(filename, source, size, parsed.format, parsed.rowCount, parsed.duration, JSON.stringify(summariseChannels(parsed.channels)), clip.id);
    queueRemoval(telemetryFiles(clip));
    return replaceDetectedLaps(clip.id, parsed);
  });
  const fresh = currentClip(req);
  res.json({ ok: true, clip: pushClip(fresh), laps: pushLaps(fresh), lapsDetected: detected });
}
clipMediaRouter.post("/:id/data", authClip, requireOwner, upload("data", ingestData));
clipMediaRouter.post("/:id/data/convert", authClip, requireOwner, async (req, res) => {
  const filename = req.clip!.data_source_filename ?? req.clip!.data_filename;
  if (!filename || !isXrkExtension(filename)) throw new HttpError(422, "No original logger file is attached");
  const session = stageStoredFile("telemetry", filename);
  try { await ingestData(session, req, res); } finally { session.cleanup(); }
});
clipMediaRouter.get("/:id/data", authClip, requireAuth, (req, res) => {
  streamMedia(req, res, "telemetry", req.clip!.data_filename, req.clip!.data_mime ?? "text/csv");
});
clipMediaRouter.patch("/:id/data/sync", authClip, requireOwner, (req, res) => {
  const clip = req.clip!;
  if (!clip.data_filename) throw new HttpError(400, "No telemetry attached");
  const offset = number(req.body?.syncOffsetSeconds, "Sync offset", -7200, 7200);
  db.prepare("UPDATE clips SET data_sync_offset_seconds = ? WHERE id = ?").run(offset, clip.id);
  res.json({ ok: true, clip: pushClip(currentClip(req)) });
});
clipMediaRouter.delete("/:id/data", authClip, requireOwner, (req, res) => {
  const clip = req.clip!;
  transaction(() => {
    queueRemoval(telemetryFiles(clip));
    removeTelemetryLaps(clip);
    db.prepare(`UPDATE clips SET data_filename = NULL, data_source_filename = NULL, data_mime = NULL, data_size = NULL, data_format = NULL, data_row_count = NULL, data_duration_seconds = NULL, data_channels_json = NULL, data_sync_offset_seconds = 0 WHERE id = ?`).run(clip.id);
  });
  flushRemovals();
  const fresh = currentClip(req);
  res.json({ ok: true, clip: pushClip(fresh), laps: pushLaps(fresh) });
});
clipMediaRouter.get("/:id/video", authClip, requireAuth, (req, res) => streamMedia(req, res, "video", req.clip!.video_filename, req.clip!.video_mime ?? "video/mp4"));
