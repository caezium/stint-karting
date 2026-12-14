import { useEffect, useRef, useState } from "react";
import { decodeArray, decodeContext, responseField, type HistoryEntry, type ReviewContext } from "@stint/shared";
import { coachingRequest, errorMessage, postJson, sessionUrl } from "../lib/coaching-api";

type DraftContext = { sessionId: string; label: string; context: ReviewContext | null };
type Draft = { id: string; kind: HistoryEntry["kind"]; body: string; accepted: boolean; contexts: DraftContext[]; segments: { start: number; end: number; text: string }[] };
function fieldString(value: unknown, field: string) { const result = responseField(value, field); if (typeof result !== "string") throw new Error("Invalid draft response"); return result; }
function decodeDraft(value: unknown): Draft {
  const kind = responseField(value, "kind"), accepted = responseField(value, "accepted");
  if (kind !== "note" && kind !== "setup" && kind !== "reflection" || typeof accepted !== "boolean") throw new Error("Invalid draft state");
  return { id: fieldString(value, "id"), kind, body: fieldString(value, "body"), accepted,
    contexts: decodeArray(responseField(value, "contexts"), (raw) => ({ sessionId: fieldString(raw, "sessionId"), label: fieldString(raw, "label"), context: decodeContext(responseField(raw, "context")) })),
    segments: decodeArray(responseField(value, "segments"), (raw) => { const start = responseField(raw, "start"), end = responseField(raw, "end"); if (typeof start !== "number" || typeof end !== "number") throw new Error("Invalid transcript timing"); return { start, end, text: fieldString(raw, "text") }; }) };
}
export function AiDebrief({ projectId, sessionId, debriefId }: { projectId: string; sessionId: string; debriefId: string }) {
  const base = `${sessionUrl(projectId, sessionId)}/debriefs/${debriefId}/drafts`;
  const [consent, setConsent] = useState(false), [configured, setConfigured] = useState(false), [drafts, setDrafts] = useState<Draft[]>([]);
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null), [generated, setGenerated] = useState(false);
  const controller = useRef<AbortController | null>(null);
  useEffect(() => {
    const load = new AbortController();
    void coachingRequest(base, { signal: load.signal }).then((value) => { setConfigured(responseField(value, "configured") === true); setDrafts(decodeArray(responseField(value, "drafts"), decodeDraft)); }).catch((error) => { if (!load.signal.aborted) setError(errorMessage(error)); });
    return () => { load.abort(); controller.current?.abort(); };
  }, [base]);
  async function generate() {
    const pending = new AbortController(); controller.current = pending; setBusy(true); setError(null);
    try { const result = await postJson(base, { consent }, pending.signal); setDrafts(decodeArray(responseField(result, "drafts"), decodeDraft)); setGenerated(true); }
    catch (error) { setError(pending.signal.aborted ? "AI processing cancelled; recording retained" : errorMessage(error)); }
    finally { setBusy(false); controller.current = null; }
  }
  return <section className="border-t border-border mt-3 pt-3 space-y-2" aria-label="AI debrief drafts">
    {!drafts.length && <><label><input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} /> Send this recording to OpenAI to draft notes using my API account</label>
      <button disabled={!consent || !configured || busy} onClick={() => void generate()}>{busy ? "Transcribing and drafting…" : "Generate editable drafts"}</button>
      {!configured && <p className="text-xs text-muted-foreground">Add your OpenAI API key to Stint’s local configuration to enable draft notes.</p>}
      {generated && <p>No debrief observations were extracted. The original recording is saved.</p>}
    </>}
    {busy && <button onClick={() => controller.current?.abort()}>Cancel AI processing</button>}
    {error && <p role="alert" className="text-red-300">{error}</p>}
    {drafts.map((draft) => <DraftEditor key={draft.id} draft={draft} base={base} sessionId={sessionId} onAccepted={() => { setDrafts((items) => items.map((item) => item.id === draft.id ? { ...item, accepted: true } : item)); window.dispatchEvent(new Event("stint:history-saved")); }} />)}
  </section>;
}
function DraftEditor({ draft, base, sessionId, onAccepted }: { draft: Draft; base: string; sessionId: string; onAccepted: () => void }) {
  const [body, setBody] = useState(draft.body), [kind, setKind] = useState(draft.kind), [target, setTarget] = useState(draft.contexts.length === 1 ? "0" : "session");
  const [error, setError] = useState<string | null>(null), [busy, setBusy] = useState(false);
  async function accept() {
    const chosen = target === "session" ? null : draft.contexts[Number(target)];
    setBusy(true); setError(null);
    try { await postJson(`${base}/${draft.id}/accept`, { body, kind, sessionId: chosen?.sessionId ?? sessionId, context: chosen?.context ?? null }); onAccepted(); }
    catch (error) { setError(errorMessage(error)); } finally { setBusy(false); }
  }
  return <article className="border border-border rounded-md p-3 space-y-2">
    {draft.accepted ? <p className="text-sm">Saved to debrief history.</p> : <>
      <label>Draft type<select value={kind} onChange={(e) => { const value = e.target.value; if (value === "note" || value === "setup" || value === "reflection") setKind(value); }}><option value="note">Note</option><option value="setup">Setup change</option><option value="reflection">Reflection</option></select></label>
      <label>Editable AI draft<textarea rows={3} value={body} onChange={(e) => setBody(e.target.value)} /></label>
      <label>Link this note to<select value={target} onChange={(e) => setTarget(e.target.value)}><option value="session">Whole starting session · no position</option>{draft.contexts.map((context, index) => <option key={index} value={index}>{context.label}</option>)}</select></label>
      {draft.contexts.length > 1 && <p className="text-xs text-muted-foreground">The review moved during this speech. Choose a position if the note refers to one.</p>}
      <button disabled={busy || !body.trim()} onClick={() => void accept()}>Accept edited note</button>
    </>}
    <details><summary className="cursor-pointer text-xs">Source transcript</summary>{draft.segments.map((segment, i) => <p key={i} className="text-sm mt-2"><span className="text-muted-foreground tabular-nums">{segment.start.toFixed(1)}–{segment.end.toFixed(1)} s: </span>{segment.text}</p>)}</details>
    {error && <p role="alert" className="text-red-300">{error}</p>}
  </article>;
}
