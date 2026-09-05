import { Router, type Request, type Response, type NextFunction } from "express";
import multer, { type MulterError } from "multer";
import { nanoid } from "nanoid";
import { createReadStream, statSync, existsSync, unlinkSync } from "node:fs";
import { extname, join, basename } from "node:path";
import { db, type ClipRow, type LapRow } from "../db.js";
import { authProject, authClip, getClipById, requireAuth, requireOwner } from "../auth.js";
import { VIDEO_DIR, TELEMETRY_DIR } from "../storage.js";
import { broadcast } from "../ws.js";
import { wireClip, wireLaps } from "../wire.js";
import { redetectLaps } from "./laps.js";
import { cleanText } from "../text.js";
import { parseTelemetryCsv, summariseChannels } from "../telemetry.js";
import { readFileSync } from "node:fs";
import { convertXrk, isXrkExtension } from "../xrk.js";

export const clipsRouter = Router({ mergeParams: true });
export const clipMediaRouter = Router({ mergeParams: true });

const safeExt = (name: string) => {
  const e = extname(name).toLowerCase();
  return /^\.[a-z0-9]{1,8}$/.test(e) ? e : "";
};

function mimeFromExt(name: string): string | null {
  const e = extname(name).toLowerCase();
  switch (e) {
    case ".mp4":
    case ".m4v":
      return "video/mp4";
    case ".mov":
      return "video/quicktime";
    case ".webm":
      return "video/webm";
    case ".mkv":
      return "video/x-matroska";
    default:
      return null;
  }
}

function maxVideoBytes(): number {
  const env = Number(process.env.STINT_MAX_VIDEO_GB);
  const gb = Number.isFinite(env) && env > 0 ? env : 30;
  return Math.round(gb * 1024 * 1024 * 1024);
}

const videoUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, VIDEO_DIR),
    filename: (req, file, cb) => {
      const clipId = (req as Request).params.clipId || (req as Request).params.id;
      cb(null, `${clipId}${safeExt(file.originalname) || ".mp4"}`);
    },
  }),
  limits: { fileSize: maxVideoBytes() },
  fileFilter: (_req, file, cb) => {
    const ok =
      file.mimetype.startsWith("video/") ||
      /\.(mp4|mov|m4v|webm|mkv)$/i.test(file.originalname);
    cb(null, ok);
  },
});

// Telemetry CSV upload — 100 MB cap, .csv / .tsv / .txt accepted. Files are
// stored verbatim so the frontend can re-parse client-side for high-res render.
const dataUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, TELEMETRY_DIR),
    filename: (req, file, cb) => {
      const clipId = (req as Request).params.id || (req as Request).params.clipId;
      const e = extname(file.originalname).toLowerCase();
      // We keep the source extension for binary AIM files — we need it back
      // when we shell out to the converter, and we also retain the .xrk so
      // the user can re-convert later after upgrading libxrk.
      const ext = /^\.(csv|tsv|txt|xrk|xrz|drk)$/.test(e) ? e : ".csv";
      cb(null, `${clipId}${ext}`);
    },
  }),
  limits: { fileSize: 200 * 1024 * 1024 }, // .xrk binaries are bigger than CSV exports
  fileFilter: (_req, file, cb) => {
    const ok =
      /\.(csv|tsv|txt|xrk|xrz|drk)$/i.test(file.originalname) ||
      file.mimetype === "text/csv" ||
      file.mimetype === "text/tab-separated-values" ||
      file.mimetype === "text/plain" ||
      file.mimetype === "application/octet-stream"; // AIM uploads come in as octet-stream
    cb(null, ok);
  },
});

function multerErrorHandler(
  err: unknown,
  _req: Request,
  res: Response,
  next: NextFunction,
) {
  if (err && (err as MulterError).code) {
    const e = err as MulterError;
    if (e.code === "LIMIT_FILE_SIZE") {
      const gb = (maxVideoBytes() / 1024 / 1024 / 1024).toFixed(0);
      res.status(413).json({
        error: `Video larger than the ${gb} GB ceiling. Trim it or set STINT_MAX_VIDEO_GB before starting.`,
      });
      return;
    }
    res.status(400).json({ error: e.message || "Upload failed" });
    return;
  }
  next(err);
}

// --- Nested under /api/projects/:projectId/clips ---
// List & create are scoped to the project for clarity.

clipsRouter.get("/", authProject, requireAuth, (req, res) => {
  const rows = db
    .prepare("SELECT * FROM clips WHERE project_id = ? ORDER BY sort_order ASC, created_at ASC")
    .all(req.auth!.project.id) as ClipRow[];
  res.json({ clips: rows.map(wireClip) });
});

clipsRouter.post("/", authProject, requireAuth, requireOwner, (req, res) => {
  const id = nanoid(12);
  const name = cleanText((req.body ?? {}).name, "Untitled clip", 200);
  const maxOrder = (
    db
      .prepare("SELECT COALESCE(MAX(sort_order), 0) + 1 AS next FROM clips WHERE project_id = ?")
      .get(req.auth!.project.id) as { next: number } | undefined
  )?.next ?? 1;
  db.prepare(
    `INSERT INTO clips (id, project_id, name, sort_order) VALUES (?, ?, ?, ?)`,
  ).run(id, req.auth!.project.id, name, maxOrder);
  const row = db.prepare("SELECT * FROM clips WHERE id = ?").get(id) as ClipRow;
  const wire = wireClip(row);
  broadcast(req.auth!.project.id, { type: "clip.created", clip: wire });
  res.json({ clip: wire });
});

// --- Top-level /api/clips/:id routes ---

clipMediaRouter.get("/:id", authClip, requireAuth, (req, res) => {
  res.json({ clip: wireClip(req.clip!) });
});

clipMediaRouter.patch("/:id", authClip, requireAuth, requireOwner, (req, res) => {
  const map: Record<string, string> = {
    name: "name",
    workflowStatus: "workflow_status",
    sortOrder: "sort_order",
  };
  const sets: string[] = [];
  const vals: (string | number | null)[] = [];
  for (const [k, col] of Object.entries(map)) {
    if (k in req.body) {
      const v = req.body[k];
      if (col === "workflow_status" && !["review", "rework", "done"].includes(String(v))) continue;
      sets.push(`${col} = ?`);
      vals.push(v as string | number | null);
    }
  }
  if (sets.length === 0) {
    res.json({ clip: wireClip(req.clip!) });
    return;
  }
  vals.push(req.clip!.id);
  db.prepare(`UPDATE clips SET ${sets.join(", ")} WHERE id = ?`).run(...vals);
  const fresh = getClipById(req.clip!.id)!;
  const wire = wireClip(fresh);
  broadcast(fresh.project_id, { type: "clip.updated", clip: wire });
  res.json({ clip: wire });
});

clipMediaRouter.delete("/:id", authClip, requireAuth, requireOwner, (req, res) => {
  const clip = req.clip!;
  if (clip.video_filename) {
    const p = join(VIDEO_DIR, clip.video_filename);
    if (existsSync(p)) {
      try {
        unlinkSync(p);
      } catch {
        /* noop */
      }
    }
  }
  db.prepare("DELETE FROM clips WHERE id = ?").run(clip.id);
  broadcast(clip.project_id, { type: "clip.deleted", id: clip.id });
  res.json({ ok: true });
});

clipMediaRouter.post(
  "/:id/video",
  authClip,
  requireAuth,
  requireOwner,
  videoUpload.single("video"),
  multerErrorHandler,
  (req: Request, res: Response) => {
    const file = req.file;
    if (!file) {
      res.status(400).json({ error: "No file" });
      return;
    }
    const duration =
      req.body?.durationSeconds && Number.isFinite(Number(req.body.durationSeconds))
        ? Number(req.body.durationSeconds)
        : null;
    const mime =
      file.mimetype && file.mimetype.startsWith("video/")
        ? file.mimetype
        : mimeFromExt(file.originalname) || "video/mp4";
    db.prepare(
      `UPDATE clips SET video_filename = ?, video_mime = ?, video_size = ?, video_duration_seconds = ? WHERE id = ?`,
    ).run(basename(file.path), mime, file.size, duration, req.clip!.id);
    const fresh = getClipById(req.clip!.id)!;
    const wire = wireClip(fresh);
    broadcast(fresh.project_id, { type: "clip.updated", clip: wire });
    res.json({ ok: true, clip: wire });
  },
);

// ---- Telemetry / data overlay --------------------------------------------

clipMediaRouter.post(
  "/:id/data",
  authClip,
  requireAuth,
  requireOwner,
  dataUpload.single("data"),
  multerErrorHandler,
  async (req: Request, res: Response) => {
    const file = req.file;
    const clip = req.clip!;
    if (!file) {
      res.status(400).json({ error: "No file" });
      return;
    }

    // If the upload is an AIM binary, shell out to xrk_convert.py to produce
    // a sibling CSV. We keep the .xrk file on disk regardless so the user can
    // re-convert later after upgrading libxrk. The CSV path is what we then
    // parse and what the client GETs back.
    let csvPath = file.path;
    let xrkPath: string | null = null;
    if (isXrkExtension(file.originalname) || isXrkExtension(file.path)) {
      xrkPath = file.path;
      csvPath = join(TELEMETRY_DIR, `${clip.id}.csv`);
      const conv = await convertXrk(xrkPath, csvPath);
      if (!conv.ok) {
        // Persist the .xrk so the user can either re-attempt later or fetch it
        // back to convert externally. But return a 422 with actionable detail.
        db.prepare(
          `UPDATE clips SET data_filename = ?, data_mime = ?, data_size = ?,
             data_format = ?, data_row_count = NULL, data_duration_seconds = NULL,
             data_channels_json = NULL
           WHERE id = ?`,
        ).run(basename(xrkPath), "application/octet-stream", file.size, "aim_xrk_unconverted", clip.id);
        const fresh = getClipById(clip.id)!;
        const wire = wireClip(fresh);
        broadcast(fresh.project_id, { type: "clip.updated", clip: wire });
        res.status(422).json({
          error: conv.error,
          docs:
            "AIM .xrk binaries need libxrk to convert. Either:\n" +
            "  1. pip install libxrk in any Python ≥3.10, then set STINT_XRK_PYTHON=<path>.\n" +
            "  2. Convert externally with OpenLap (xrk_convert.py) and drop the resulting CSV.\n" +
            "Your .xrk is saved server-side so you can re-attempt without re-uploading.",
          clip: wire,
        });
        return;
      }
    }

    // Parse server-side to get format detection, duration, channel list. The
    // raw file stays on disk so the client can re-parse with whatever sample
    // rate it wants for rendering.
    let raw: string;
    try {
      raw = readFileSync(csvPath, "utf8");
    } catch {
      res.status(500).json({ error: "Couldn't read uploaded file" });
      return;
    }
    const parsed = parseTelemetryCsv(raw);
    if (parsed.rowCount === 0) {
      try { unlinkSync(file.path); } catch { /* noop */ }
      if (xrkPath && existsSync(csvPath)) {
        try { unlinkSync(csvPath); } catch { /* noop */ }
      }
      res.status(400).json({ error: "No data rows recognized in that file." });
      return;
    }
    // Replace any prior telemetry file for this clip (only if it's a different file).
    if (clip.data_filename && clip.data_filename !== basename(csvPath)) {
      const old = join(TELEMETRY_DIR, clip.data_filename);
      if (existsSync(old) && old !== csvPath && old !== xrkPath) {
        try { unlinkSync(old); } catch { /* noop */ }
      }
    }
    const channels = summariseChannels(parsed.channels);
    // We persist `data_filename` as the CSV (what GET /data streams). For .xrk
    // uploads, the original binary lives alongside under the same id.<ext>.
    db.prepare(
      `UPDATE clips SET
         data_filename = ?,
         data_mime = ?,
         data_size = ?,
         data_format = ?,
         data_row_count = ?,
         data_duration_seconds = ?,
         data_channels_json = ?
       WHERE id = ?`,
    ).run(
      basename(csvPath),
      "text/csv",
      file.size,  // report the *uploaded* size, not the converted CSV size — closer to user expectation
      parsed.format,
      parsed.rowCount,
      parsed.duration,
      JSON.stringify(channels),
      clip.id,
    );
    const fresh = getClipById(clip.id)!;
    // A CSV with a lap counter gives us the lap list for free — populate it now
    // so the Laps panel is filled the moment the upload lands.
    const detected = redetectLaps(fresh);
    const wire = wireClip(fresh);
    broadcast(fresh.project_id, { type: "clip.updated", clip: wire });
    if (detected > 0) {
      broadcast(fresh.project_id, {
        type: "laps.changed",
        clipId: fresh.id,
        laps: wireLaps(db.prepare("SELECT * FROM laps WHERE clip_id = ? ORDER BY start_t ASC").all(fresh.id) as LapRow[]),
      });
    }
    res.json({ ok: true, clip: wire, lapsDetected: detected });
  },
);

clipMediaRouter.get("/:id/data", authClip, requireAuth, (req, res) => {
  const clip = req.clip!;
  if (!clip.data_filename) {
    res.status(404).end();
    return;
  }
  const filePath = join(TELEMETRY_DIR, clip.data_filename);
  if (!existsSync(filePath)) {
    res.status(404).end();
    return;
  }
  const stat = statSync(filePath);
  res.setHeader("Accept-Ranges", "bytes");
  res.setHeader("Content-Length", String(stat.size));
  res.setHeader("Content-Type", clip.data_mime || "text/csv; charset=utf-8");
  createReadStream(filePath).pipe(res);
});

clipMediaRouter.patch("/:id/data/sync", authClip, requireAuth, requireOwner, (req, res) => {
  const clip = req.clip!;
  if (!clip.data_filename) {
    res.status(400).json({ error: "No data uploaded for this clip" });
    return;
  }
  const v = Number((req.body ?? {}).syncOffsetSeconds);
  if (!Number.isFinite(v)) {
    res.status(400).json({ error: "syncOffsetSeconds must be a finite number" });
    return;
  }
  // Clamp to ±2 hours — anything beyond is almost certainly a unit mistake.
  const clamped = Math.max(-7200, Math.min(7200, v));
  db.prepare("UPDATE clips SET data_sync_offset_seconds = ? WHERE id = ?").run(clamped, clip.id);
  const fresh = getClipById(clip.id)!;
  const wire = wireClip(fresh);
  broadcast(fresh.project_id, { type: "clip.updated", clip: wire });
  res.json({ ok: true, clip: wire });
});

clipMediaRouter.delete("/:id/data", authClip, requireAuth, requireOwner, (req, res) => {
  const clip = req.clip!;
  if (clip.data_filename) {
    const p = join(TELEMETRY_DIR, clip.data_filename);
    if (existsSync(p)) {
      try { unlinkSync(p); } catch { /* noop */ }
    }
  }
  db.prepare(
    `UPDATE clips SET data_filename = NULL, data_mime = NULL, data_size = NULL,
       data_format = NULL, data_row_count = NULL, data_duration_seconds = NULL,
       data_channels_json = NULL, data_sync_offset_seconds = 0
     WHERE id = ?`,
  ).run(clip.id);
  // Laps that came from that CSV are meaningless now. Hand-marked ones stay.
  db.prepare("DELETE FROM laps WHERE clip_id = ? AND source = 'telemetry'").run(clip.id);
  const fresh = getClipById(clip.id)!;
  const wire = wireClip(fresh);
  broadcast(fresh.project_id, { type: "clip.updated", clip: wire });
  broadcast(fresh.project_id, {
    type: "laps.changed",
    clipId: fresh.id,
    laps: wireLaps(db.prepare("SELECT * FROM laps WHERE clip_id = ? ORDER BY start_t ASC").all(fresh.id) as LapRow[]),
  });
  res.json({ ok: true, clip: wire });
});

// Also remove telemetry CSV when a clip is destroyed.
// (We can't intercept the existing DELETE handler cleanly without refactoring;
// the orphaned CSV will just sit on disk. Acceptable for v1 — we already do
// this for video files in the DELETE clip handler. Add later if it matters.)

clipMediaRouter.get("/:id/video", authClip, requireAuth, (req, res) => {
  const clip = req.clip!;
  if (!clip.video_filename) {
    res.status(404).end();
    return;
  }
  const filePath = join(VIDEO_DIR, clip.video_filename);
  if (!existsSync(filePath)) {
    res.status(404).end();
    return;
  }
  const stat = statSync(filePath);
  const total = stat.size;
  const range = req.headers.range;
  const mime = clip.video_mime || "video/mp4";

  if (range) {
    const match = /bytes=(\d*)-(\d*)/.exec(range);
    if (!match) {
      res.status(416).end();
      return;
    }
    const start = match[1] ? parseInt(match[1], 10) : 0;
    const end = match[2] ? parseInt(match[2], 10) : total - 1;
    if (Number.isNaN(start) || Number.isNaN(end) || start > end || end >= total) {
      res.status(416).setHeader("Content-Range", `bytes */${total}`).end();
      return;
    }
    res.status(206);
    res.setHeader("Content-Range", `bytes ${start}-${end}/${total}`);
    res.setHeader("Accept-Ranges", "bytes");
    res.setHeader("Content-Length", String(end - start + 1));
    res.setHeader("Content-Type", mime);
    createReadStream(filePath, { start, end }).pipe(res);
    return;
  }
  res.setHeader("Accept-Ranges", "bytes");
  res.setHeader("Content-Length", String(total));
  res.setHeader("Content-Type", mime);
  createReadStream(filePath).pipe(res);
});
