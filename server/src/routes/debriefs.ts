import { Router } from "express";
import { nanoid } from "nanoid";
import { db } from "../db.js";
import { dbNumber, dbString, getSession, reviewContext } from "../coaching-store.js";
import { HttpError, param } from "../http.js";
import { number, object, text } from "../validation.js";
import { upload } from "../files.js";
import { streamMedia } from "../media.js";
import { debriefAiRouter } from "./debrief-ai.js";

db.exec(`CREATE TABLE IF NOT EXISTS session_debriefs (
  id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  audio_file TEXT NOT NULL, mime TEXT NOT NULL, duration REAL NOT NULL,
  context_json TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now'))
)`);
export const debriefRouter = Router({ mergeParams: true });
debriefRouter.use((req, _res, next) => {
  if (!req.auth) throw new HttpError(403, "Owner access required");
  getSession(req.auth.project.id, param(req, "sessionId")); next();
});
debriefRouter.get("/", (req, res) => {
  res.json({ debriefs: db.prepare("SELECT id,duration,created_at FROM session_debriefs WHERE session_id=? ORDER BY rowid").all(param(req, "sessionId")).map((row) => ({ id: dbString(row.id), duration: dbNumber(row.duration), createdAt: dbString(row.created_at) })) });
});
debriefRouter.post("/", upload("audio", (staged, req, res) => {
  const body = object(req.body), duration = number(Number(body.duration), "Recording duration", 0.1, 7200);
  let raw: unknown;
  try { raw = JSON.parse(text(body.contexts, "Review context", 1000000)); }
  catch { throw new HttpError(400, "Invalid debrief context timeline"); }
  if (!Array.isArray(raw) || !raw.length || raw.length > 5000) throw new HttpError(400, "Invalid debrief context timeline");
  let previous = -1;
  const contexts = raw.map((item: unknown) => {
    const row = object(item), elapsed = number(row.elapsed, "Recording elapsed time", 0, duration + 0.1);
    if (elapsed < previous) throw new HttpError(400, "Recording context must be in chronological order"); previous = elapsed;
    const sessionId = text(row.sessionId, "Reviewed session", 100);
    const context = reviewContext(row.context, req.auth!.project.id, sessionId);
    if (typeof row.playing !== "boolean") throw new HttpError(400, "Invalid playback state");
    return { elapsed, sessionId, context, playing: row.playing };
  });
  const id = nanoid(12), file = staged.publish("audio");
  const mime = staged.file.originalname.endsWith(".mp4") || staged.file.originalname.endsWith(".m4a") ? "audio/mp4" : staged.file.originalname.endsWith(".ogg") ? "audio/ogg" : "audio/webm";
  staged.commit(() => db.prepare("INSERT INTO session_debriefs (id,session_id,audio_file,mime,duration,context_json) VALUES (?,?,?,?,?,?)").run(id, param(req, "sessionId"), file, mime, duration, JSON.stringify(contexts)));
  res.status(201).json({ id });
}));
debriefRouter.use("/:debriefId/drafts", debriefAiRouter);
debriefRouter.get("/:debriefId/:resource", (req, res) => {
  const row = db.prepare("SELECT * FROM session_debriefs WHERE id=? AND session_id=?").get(param(req, "debriefId"), param(req, "sessionId"));
  if (!row) throw new HttpError(404, "Debrief not found");
  if (param(req, "resource") === "context") { res.json({ contexts: JSON.parse(dbString(row.context_json)) }); return; }
  if (param(req, "resource") !== "audio") throw new HttpError(404, "Resource not found");
  streamMedia(req, res, "audio", dbString(row.audio_file), dbString(row.mime));
});
