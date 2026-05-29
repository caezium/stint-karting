import { Router, type Request, type Response, type NextFunction } from "express";
import multer, { type MulterError } from "multer";
import { nanoid } from "nanoid";
import { createReadStream, statSync, existsSync, unlinkSync } from "node:fs";
import { extname, join, basename } from "node:path";
import { db, type ClipRow } from "../db.js";
import { authProject, authClip, getClipById, requireAuth, requireOwner } from "../auth.js";
import { VIDEO_DIR } from "../storage.js";
import { broadcast } from "../ws.js";
import { wireClip } from "../wire.js";
import { cleanText } from "../text.js";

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
