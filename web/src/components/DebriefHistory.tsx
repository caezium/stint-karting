import { useState } from "react";
import type { HistoryEntry, ReviewContext } from "@stint/shared";
import { errorMessage, postJson, sessionUrl } from "../lib/coaching-api";

export function DebriefHistory({ projectId, sessionId, entries, context, refresh, seek, sourceFrame }: {
  projectId: string; sessionId: string; entries: HistoryEntry[]; context: ReviewContext | null; refresh: () => Promise<void>; seek: (time: number) => void; sourceFrame: (anchor: NonNullable<ReviewContext["video"]>) => void;
}) {
  const [kind, setKind] = useState<HistoryEntry["kind"]>("note"), [body, setBody] = useState(""), [anchor, setAnchor] = useState(true);
  const [effective, setEffective] = useState(""), [editing, setEditing] = useState<string | null>(null), [editBody, setEditBody] = useState("");
  const [error, setError] = useState<string | null>(null), [busy, setBusy] = useState(false);
  async function save() {
    setBusy(true); setError(null);
    try {
      if (editing) await postJson(`${sessionUrl(projectId, sessionId)}/entries/${editing}`, { body: editBody }, undefined, "PATCH");
      else await postJson(`${sessionUrl(projectId, sessionId)}/entries`, { kind, body, context: anchor && kind === "note" ? context : null, effectiveAt: kind === "setup" && effective ? new Date(effective).toISOString() : null });
      await refresh(); setBody(""); setEditing(null);
    } catch (error) { setError(errorMessage(error)); } finally { setBusy(false); }
  }
  return <section className="coach-card space-y-3" aria-label="Debrief history">
    <h2 className="text-lg font-medium text-balance">Debrief</h2>
    {editing ? <p>Editing saved entry <button onClick={() => setEditing(null)}>Cancel edit</button></p> : <label>Entry type<select value={kind} onChange={(e) => { const value = e.target.value; if (value === "note" || value === "setup" || value === "reflection") setKind(value); }}><option value="note">Note</option><option value="setup">Setup change</option><option value="reflection">Reflection</option></select></label>}
    <label>{editing ? "Edit entry" : "Observation"}<textarea value={editing ? editBody : body} onChange={(e) => editing ? setEditBody(e.target.value) : setBody(e.target.value)} rows={4} placeholder="What did you notice, change, or want to try next?" /></label>
    {!editing && kind === "note" && <label className="flex gap-2 items-center"><input type="checkbox" checked={anchor} onChange={(e) => setAnchor(e.target.checked)} />Link to the current review position{context && anchor ? ` (${context.dataTime.toFixed(2)} s)` : ""}</label>}
    {!editing && kind === "setup" && <label>Took effect at<input type="datetime-local" value={effective} onChange={(e) => setEffective(e.target.value)} /></label>}
    <button className="coach-primary" disabled={busy || !(editing ? editBody : body).trim()} onClick={() => void save()}>{busy ? "Saving…" : editing ? "Save changes" : "Save entry"}</button>
    {error && <p role="alert" className="text-red-300">{error}</p>}
    {!entries.length && <p className="text-sm text-muted-foreground">Save an observation to start this session’s history.</p>}
    <ol className="space-y-4">{entries.map((entry) => <li key={entry.id} className="border-t border-border pt-3">
      <div className="flex justify-between gap-2 text-xs text-muted-foreground"><span>{entry.kind === "setup" ? "Setup change" : entry.kind === "reflection" ? "Reflection" : "Note"}</span><span>{entry.createdAt}</span></div>
      <p className="whitespace-pre-wrap text-pretty my-2">{entry.body}</p>
      {entry.effectiveAt && <p className="text-xs text-muted-foreground">Effective {new Date(entry.effectiveAt).toLocaleString()}</p>}
      {entry.source && <a className="text-xs underline" href={`${sessionUrl(projectId, entry.source.sessionId)}/debriefs/${entry.source.debriefId}/audio`}>AI-assisted note · source debrief recording</a>}
      {entry.context?.video && <button onClick={() => { if (entry.context?.video) sourceFrame(entry.context.video); }}>Review original onboard frame</button>}
      <div className="flex gap-2">{entry.context && <button onClick={() => seek(entry.context!.dataTime)}>Review at {entry.context.dataTime.toFixed(2)} s</button>}<button onClick={() => { setEditing(entry.id); setEditBody(entry.body); }}>Edit</button></div>
    </li>)}</ol>
  </section>;
}
