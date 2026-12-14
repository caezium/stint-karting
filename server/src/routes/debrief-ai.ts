import { Router } from "express";
import { nanoid } from "nanoid";
import { decodeContext } from "@stint/shared";
import { db, transaction } from "../db.js";
import { dbString, getSession, reviewContext } from "../coaching-store.js";
import { filePath } from "../files.js";
import { HttpError, param } from "../http.js";
import { object, text } from "../validation.js";
import { generateNotes, parseTranscript, transcribeDebrief } from "../debrief-ai.js";

db.exec(`CREATE TABLE IF NOT EXISTS debrief_transcripts (debrief_id TEXT PRIMARY KEY REFERENCES session_debriefs(id) ON DELETE CASCADE, segments_json TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS debrief_drafts (
 id TEXT PRIMARY KEY, debrief_id TEXT NOT NULL REFERENCES session_debriefs(id) ON DELETE CASCADE,
 kind TEXT NOT NULL, body TEXT NOT NULL, segments_json TEXT NOT NULL, contexts_json TEXT NOT NULL,
 accepted_entry_id TEXT REFERENCES session_entries(id) ON DELETE SET NULL
)`);
if (!db.prepare("PRAGMA table_info(session_entries)").all().some((row) => row.name === "source_json")) db.exec("ALTER TABLE session_entries ADD COLUMN source_json TEXT");
const active = new Set<string>();
export const debriefAiRouter = Router({ mergeParams: true });
debriefAiRouter.use((req, _res, next) => {
  const row = db.prepare("SELECT * FROM session_debriefs WHERE id=? AND session_id=?").get(param(req, "debriefId"), param(req, "sessionId"));
  if (!row) throw new HttpError(404, "Debrief not found"); next();
});
function drafts(debriefId: string) {
  return db.prepare("SELECT * FROM debrief_drafts WHERE debrief_id=? ORDER BY rowid").all(debriefId).map((row) => ({ id: row.id, kind: row.kind, body: row.body, segments: JSON.parse(dbString(row.segments_json)), contexts: JSON.parse(dbString(row.contexts_json)), accepted: row.accepted_entry_id !== null }));
}
debriefAiRouter.get("/", (req, res) => res.json({ configured: !!process.env.STINT_OPENAI_API_KEY, drafts: drafts(param(req, "debriefId")) }));
debriefAiRouter.post("/", async (req, res) => {
  if (object(req.body).consent !== true) throw new HttpError(400, "Explicit permission to send this recording to OpenAI is required");
  const key = process.env.STINT_OPENAI_API_KEY;
  if (!key) throw new HttpError(503, "Set STINT_OPENAI_API_KEY on the local server to enable OpenAI drafts");
  const id = param(req, "debriefId");
  if (active.has(id)) throw new HttpError(409, "This debrief is already being processed");
  const existing = drafts(id); if (existing.length) { res.json({ drafts: existing }); return; }
  const recording = db.prepare("SELECT * FROM session_debriefs WHERE id=?").get(id);
  if (!recording) throw new HttpError(404, "Debrief not found");
  const controller = new AbortController(), cancel = () => controller.abort(); res.on("close", cancel); active.add(id);
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(300000)]);
  try {
    const cached = db.prepare("SELECT segments_json FROM debrief_transcripts WHERE debrief_id=?").get(id);
    const segments = cached ? parseTranscript({ segments: JSON.parse(dbString(cached.segments_json)) }) : await transcribeDebrief({ path: filePath("audio", dbString(recording.audio_file)), apiKey: key, signal });
    if (!cached) db.prepare("INSERT INTO debrief_transcripts (debrief_id,segments_json) VALUES (?,?)").run(id, JSON.stringify(segments));
    const notes = await generateNotes({ segments, apiKey: key, signal });
    const rawTimeline: unknown = JSON.parse(dbString(recording.context_json));
    if (!Array.isArray(rawTimeline)) throw new Error("Invalid recorded review context");
    const timeline = rawTimeline.map((raw: unknown) => {
      const event = object(raw), elapsed = event.elapsed;
      if (typeof elapsed !== "number") throw new Error("Invalid recording clock");
      return { sessionId: dbString(event.sessionId), elapsed, context: decodeContext(event.context), playing: event.playing === true };
    });
    transaction(() => {
      for (const note of notes) {
        const source = segments.filter((segment) => note.segmentIds.includes(segment.id));
        const start = Math.min(...source.map((segment) => segment.start)), end = Math.max(...source.map((segment) => segment.end));
        const before = timeline.filter((event) => event.elapsed <= start).at(-1);
        const during = timeline.filter((event) => event.elapsed > start && event.elapsed <= end);
        const candidates = [...(before ? [before] : []), ...during];
        const contexts = [...new Map(candidates.map((event) => {
          // Preserve seeks as separate candidates; don't pretend a spoken
          // sentence spanning several review positions has one certain anchor.
          const identity = JSON.stringify([event.sessionId, event.context]);
          const session = getSession(req.auth!.project.id, event.sessionId);
          return [identity, { sessionId: event.sessionId, context: event.context, label: `${session.driverName ?? "Unknown driver"} · ${session.name} · ${event.context?.dataTime.toFixed(2) ?? "—"} s` }];
        })).values()];
        db.prepare("INSERT INTO debrief_drafts (id,debrief_id,kind,body,segments_json,contexts_json) VALUES (?,?,?,?,?,?)").run(nanoid(12), id, note.kind, note.body, JSON.stringify(source), JSON.stringify(contexts));
      }
    });
    res.json({ drafts: drafts(id) });
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(502, signal.aborted ? "AI processing was cancelled or timed out; your recording is saved" : error instanceof Error ? error.message : "AI processing failed; your recording is saved");
  } finally { active.delete(id); res.off("close", cancel); }
});
debriefAiRouter.post("/:draftId/accept", (req, res) => {
  const draft = db.prepare("SELECT * FROM debrief_drafts WHERE id=? AND debrief_id=?").get(param(req, "draftId"), param(req, "debriefId"));
  if (!draft) throw new HttpError(404, "Draft not found");
  if (draft.accepted_entry_id) { res.json({ entryId: draft.accepted_entry_id }); return; }
  const raw = object(req.body), kind = raw.kind;
  if (kind !== "note" && kind !== "setup" && kind !== "reflection") throw new HttpError(400, "Invalid entry kind");
  const target = text(raw.sessionId, "Target session", 100); getSession(req.auth!.project.id, target);
  const context = reviewContext(raw.context, req.auth!.project.id, target), body = text(raw.body, "Draft text", 20000), entryId = nanoid(12);
  const provenance = { debriefId: param(req, "debriefId"), sessionId: param(req, "sessionId"), segments: JSON.parse(dbString(draft.segments_json)) };
  transaction(() => {
    db.prepare("INSERT INTO session_entries (id,session_id,kind,body,context_json,source_json) VALUES (?,?,?,?,?,?)").run(entryId, target, kind, body, context ? JSON.stringify(context) : null, JSON.stringify(provenance));
    db.prepare("UPDATE debrief_drafts SET accepted_entry_id=? WHERE id=?").run(entryId, dbString(draft.id));
  });
  res.status(201).json({ entryId });
});
