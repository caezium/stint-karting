import { Router, type Request, type Response } from "express";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { join, extname } from "node:path";
import { nanoid } from "nanoid";
import { authProject, requireOwner } from "../auth.js";
import { db, transaction } from "../db.js";
import { HttpError, param } from "../http.js";
import { object, text } from "../validation.js";
import { Upload, upload, stageStoredFile, queueRemoval, flushRemovals } from "../files.js";
import { UPLOAD_DIR } from "../storage.js";
import { convertXrk, isXrkExtension } from "../xrk.js";
import { parseTelemetryCsv } from "@stint/shared/telemetry";
import { streamMedia } from "../media.js";
import { createSession, dbNullableString, entries, getSession, insertSessionLaps, listSessions, reviewContext, sessionFiles, sessionLaps, sessionRow } from "../coaching-store.js";
import { listMyChron, downloadMyChron, loggerHost } from "../mychron.js";
import { recordings, recordingRouter } from "./session-recordings.js";
import { debriefRouter } from "./debriefs.js";
import { requireLocal } from "../local-access.js";

export const sessionsRouter = Router({ mergeParams: true });
sessionsRouter.use(authProject, requireOwner);
const projectId = (req: Request) => { if (!req.auth) throw new HttpError(403, "Owner access required"); return req.auth.project.id; };
const sessionId = (req: Request) => param(req, "sessionId");

function workspace(req: Request) {
  const project = projectId(req), id = sessionId(req);
  return { session: getSession(project, id), laps: sessionLaps(id), entries: entries(project, id), recordings: recordings(id) };
}

async function prepareTelemetry(staged: Upload) {
  const binary = isXrkExtension(staged.file.originalname);
  const csvPath = binary ? join(staged.directory, "converted.csv") : staged.file.path;
  if (binary) {
    const conversion = await convertXrk(staged.file.path, csvPath);
    if (!conversion.ok) return { kind: "unconverted" as const, reason: conversion.error };
  }
  const parsed = parseTelemetryCsv(readFileSync(csvPath, "utf8"));
  if (!parsed.rowCount || !parsed.channels.length) throw new HttpError(400, "The file has no recognized telemetry channels");
  return { kind: "ready" as const, parsed, csvPath, binary };
}
async function importSession(staged: Upload, req: Request, details: unknown) {
  const prepared = await prepareTelemetry(staged);
  const original = staged.publish("telemetry");
  const csv = prepared.kind === "ready" ? prepared.binary ? staged.publish("telemetry", prepared.csvPath, ".csv") : original : null;
  return staged.commit(() => {
    const session = createSession(projectId(req), details);
    db.prepare("UPDATE sessions SET original_name=?, original_file=?, csv_file=?, conversion_error=?, duration=?, row_count=? WHERE id=?")
      .run(staged.file.originalname, original, csv, prepared.kind === "unconverted" ? prepared.reason : null, prepared.kind === "ready" ? prepared.parsed.duration : null, prepared.kind === "ready" ? prepared.parsed.rowCount : null, session.id);
    if (prepared.kind === "ready") insertSessionLaps(session.id, prepared.parsed);
    return getSession(projectId(req), session.id);
  });
}

sessionsRouter.get("/", (req, res) => res.json({ sessions: listSessions(projectId(req)) }));
sessionsRouter.post("/", (req, res) => res.status(201).json({ session: createSession(projectId(req), req.body) }));
sessionsRouter.post("/import", upload("data", async (staged, req, res) => {
  res.status(201).json({ session: await importSession(staged, req, req.body) });
}));

// One operation per logger. A cancelled request tears down its TCP/UDP resources.
const activeLoggers = new Set<string>();
async function withLogger<T>(req: Request, res: Response, action: (host: string, signal: AbortSignal) => Promise<T>) {
  requireLocal(req);
  let host: string;
  try { host = loggerHost(object(req.body).host); } catch (error) { throw new HttpError(400, error instanceof Error ? error.message : "Invalid logger address"); }
  if (activeLoggers.has(host)) throw new HttpError(409, "This logger already has an operation in progress");
  const controller = new AbortController();
  const cancel = () => controller.abort(); res.on("close", cancel); activeLoggers.add(host);
  try { return await action(host, controller.signal); }
  catch (error) { throw new HttpError(502, error instanceof Error ? error.message : "Logger operation failed"); }
  finally { activeLoggers.delete(host); res.off("close", cancel); }
}
sessionsRouter.post("/device/list", async (req, res) => {
  const sessions = await withLogger(req, res, (host, signal) => listMyChron({ host, signal }));
  res.json({ sessions, hardwareValidated: false });
});
sessionsRouter.post("/device/download", async (req, res) => {
  const body = object(req.body), filename = text(body.filename, "Logger filename", 100);
  const bytes = await withLogger(req, res, (host, signal) => downloadMyChron({ host, signal }, filename));
  const directory = mkdtempSync(join(UPLOAD_DIR, "logger-")), path = join(directory, "source" + extname(filename));
  const staged = new Upload({ path, originalname: filename, size: bytes.length }, directory);
  try {
    writeFileSync(path, bytes, { flag: "wx", mode: 0o600 });
    res.status(201).json({ session: await importSession(staged, req, body) });
  } finally { staged.cleanup(); }
});

sessionsRouter.get("/:sessionId", (req, res) => res.json(workspace(req)));
sessionsRouter.get("/:sessionId/data", (req, res) => {
  const row = sessionRow(projectId(req), sessionId(req));
  streamMedia(req, res, "telemetry", dbNullableString(row.csv_file), "text/csv");
});
sessionsRouter.get("/:sessionId/original", (req, res) => {
  const row = sessionRow(projectId(req), sessionId(req));
  res.attachment(dbNullableString(row.original_name) ?? "telemetry");
  streamMedia(req, res, "telemetry", dbNullableString(row.original_file), "application/octet-stream");
});
sessionsRouter.post("/:sessionId/convert", async (req, res) => {
  const row = sessionRow(projectId(req), sessionId(req));
  if (row.csv_file) throw new HttpError(409, "This session is already converted");
  const original = dbNullableString(row.original_file);
  if (!original) throw new HttpError(400, "No logger file is saved");
  const staged = stageStoredFile("telemetry", original);
  try {
    const prepared = await prepareTelemetry(staged);
    if (prepared.kind === "unconverted") throw new HttpError(422, prepared.reason);
    const csv = staged.publish("telemetry", prepared.csvPath, ".csv");
    staged.commit(() => {
      const current = sessionRow(projectId(req), sessionId(req));
      if (current.csv_file) throw new HttpError(409, "This session was already converted");
      db.prepare("UPDATE sessions SET csv_file=?, duration=?, row_count=?, conversion_error=NULL WHERE id=?").run(csv, prepared.parsed.duration, prepared.parsed.rowCount, sessionId(req));
      insertSessionLaps(sessionId(req), prepared.parsed);
    });
    res.json(workspace(req));
  } finally { staged.cleanup(); }
});
sessionsRouter.post("/:sessionId/entries", (req, res) => {
  getSession(projectId(req), sessionId(req)); const raw = object(req.body), kind = raw.kind;
  if (kind !== "note" && kind !== "setup" && kind !== "reflection") throw new HttpError(400, "Choose note, setup change, or reflection");
  const body = text(raw.body, "Entry text", 20000);
  const context = reviewContext(raw.context, projectId(req), sessionId(req));
  const effectiveAt = raw.effectiveAt == null ? null : text(raw.effectiveAt, "Effective date", 40);
  if (effectiveAt && !Number.isFinite(Date.parse(effectiveAt))) throw new HttpError(400, "Invalid effective date");
  db.prepare("INSERT INTO session_entries (id,session_id,kind,body,context_json,effective_at) VALUES (?,?,?,?,?,?)").run(nanoid(12), sessionId(req), kind, body, context ? JSON.stringify(context) : null, effectiveAt);
  res.status(201).json({ entries: entries(projectId(req), sessionId(req)) });
});
sessionsRouter.patch("/:sessionId/entries/:entryId", (req, res) => {
  getSession(projectId(req), sessionId(req));
  const body = text(object(req.body).body, "Entry text", 20000);
  const result = db.prepare("UPDATE session_entries SET body=?, updated_at=datetime('now') WHERE id=? AND session_id=?").run(body, param(req, "entryId"), sessionId(req));
  if (!result.changes) throw new HttpError(404, "Entry not found");
  res.json({ entries: entries(projectId(req), sessionId(req)) });
});
sessionsRouter.delete("/:sessionId", (req, res) => {
  getSession(projectId(req), sessionId(req));
  transaction(() => { queueRemoval(sessionFiles(projectId(req), sessionId(req))); db.prepare("DELETE FROM sessions WHERE id=?").run(sessionId(req)); });
  flushRemovals(); res.json({ ok: true });
});
sessionsRouter.use("/:sessionId/recordings", recordingRouter);
sessionsRouter.use("/:sessionId/debriefs", debriefRouter);
