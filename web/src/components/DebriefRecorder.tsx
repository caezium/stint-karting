import { useEffect, useRef, useState } from "react";
import { useBlocker } from "react-router-dom";
import { decodeArray, responseField, type ReviewContext } from "@stint/shared";
import { useVoiceRecording } from "../lib/useVoiceRecording";
import { coachingRequest, errorMessage, sessionUrl } from "../lib/coaching-api";
import { AiDebrief } from "./AiDebrief";

export type ReviewSnapshot = { sessionId: string; context: ReviewContext; playing: boolean };
type ContextEvent = ReviewSnapshot & { elapsed: number };
type SavedDebrief = { id: string; duration: number; createdAt: string };
function decodeDebrief(value: unknown): SavedDebrief {
  const id = responseField(value, "id"), duration = responseField(value, "duration"), createdAt = responseField(value, "createdAt");
  if (typeof id !== "string" || typeof duration !== "number" || typeof createdAt !== "string") throw new Error("Invalid saved debrief");
  return { id, duration, createdAt };
}
export function DebriefRecorder({ projectId, snapshot }: { projectId: string; snapshot: ReviewSnapshot | null }) {
  const recorder = useVoiceRecording(false), timeline = useRef<ContextEvent[]>([]), rootSession = useRef("");
  const latest = useRef(snapshot); latest.current = snapshot;
  const [error, setError] = useState<string | null>(null), [saving, setSaving] = useState(false), [saved, setSaved] = useState<SavedDebrief[]>([]), [revision, setRevision] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const unsaved = recorder.voice.kind !== "idle" || recorder.starting;
  const blocker = useBlocker(({ currentLocation, nextLocation }) => unsaved && currentLocation.pathname !== nextLocation.pathname);
  const sessionId = snapshot?.sessionId;
  useEffect(() => {
    setSaved([]); if (!sessionId) return;
    const controller = new AbortController();
    void coachingRequest(`${sessionUrl(projectId, sessionId)}/debriefs`, { signal: controller.signal }).then((value) => { if (!controller.signal.aborted) setSaved(decodeArray(responseField(value, "debriefs"), decodeDebrief)); }).catch((error) => { if (!controller.signal.aborted) setError(errorMessage(error)); });
    return () => controller.abort();
  }, [projectId, sessionId, revision]);
  useEffect(() => {
    if (recorder.voice.kind !== "recording" || !snapshot) return;
    const seconds = recorder.voice.handle.elapsedMs / 1000;
    const previous = timeline.current.at(-1);
    const contextChanged = !previous || previous.sessionId !== snapshot.sessionId || previous.context.lapId !== snapshot.context.lapId || JSON.stringify(previous.context.reference) !== JSON.stringify(snapshot.context.reference) || previous.playing !== snapshot.playing;
    const seek = previous && Math.abs(snapshot.context.dataTime - previous.context.dataTime - (previous.playing ? seconds - previous.elapsed : 0)) > 0.15;
    if (contextChanged || seek || !previous || seconds - previous.elapsed >= 1) timeline.current.push({ ...snapshot, elapsed: seconds });
  }, [snapshot, recorder.voice]);
  useEffect(() => {
    if (recorder.voice.kind !== "recording") return;
    const handle = recorder.voice.handle;
    const timer = setInterval(() => { setElapsed(handle.elapsedMs / 1000); if (timeline.current.length >= 4900 || handle.elapsedMs >= 3600000 || handle.bytesRecorded >= 45 * 1024 ** 2) void recorder.stop(); }, 500);
    return () => clearInterval(timer);
  }, [recorder.voice]);
  useEffect(() => {
    if (!unsaved) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); };
    window.addEventListener("beforeunload", warn); return () => window.removeEventListener("beforeunload", warn);
  }, [unsaved]);
  async function save() {
    if (recorder.voice.kind !== "preview") return;
    setSaving(true); setError(null);
    try {
      const voice = recorder.voice, form = new FormData(), extension = voice.mime.includes("mp4") ? "m4a" : voice.mime.includes("ogg") ? "ogg" : "webm";
      form.append("audio", voice.blob, `debrief.${extension}`); form.append("duration", String(voice.durationMs / 1000)); form.append("contexts", JSON.stringify(timeline.current));
      await coachingRequest(`${sessionUrl(projectId, rootSession.current)}/debriefs`, { method: "POST", body: form });
      recorder.reset(); if (blocker.state === "blocked") blocker.reset(); setRevision((value) => value + 1);
    } catch (error) { setError(errorMessage(error)); } finally { setSaving(false); }
  }
  return <section className="coach-recorder max-w-lg" aria-label="Debrief recorder">
    {recorder.voice.kind === "idle" && <button disabled={!snapshot || recorder.starting} onClick={() => {
      if (!latest.current) return; rootSession.current = latest.current.sessionId; timeline.current = [{ ...latest.current, elapsed: 0 }]; setError(null); setElapsed(0); void recorder.start();
    }}>{recorder.starting ? "Opening microphone…" : "Record debrief locally"}</button>}
    {recorder.starting && <button onClick={() => recorder.reset()}>Cancel microphone request</button>}
    {recorder.voice.kind === "recording" && <div className="flex gap-3 items-center"><span role="status" className="tabular-nums">Recording · {elapsed.toFixed(0)} s</span><button onClick={() => void recorder.stop()}>Stop debrief recording</button></div>}
    {recorder.voice.kind === "preview" && <div className="space-y-2"><audio controls src={recorder.voice.url} /><div className="flex flex-wrap gap-2"><button disabled={saving} onClick={() => void save()}>{saving ? "Saving recording…" : "Save debrief recording"}</button><a href={recorder.voice.url} download={`debrief.${recorder.voice.mime.includes("mp4") ? "m4a" : recorder.voice.mime.includes("ogg") ? "ogg" : "webm"}`}>Download audio</a><button disabled={saving} onClick={() => { recorder.reset(); if (blocker.state === "blocked") blocker.reset(); }}>Discard recording</button></div><p className="text-xs text-muted-foreground">Saved with the session where recording began, including the laps and comparisons reviewed.</p></div>}
    {blocker.state === "blocked" && <div className="space-y-2 mt-2"><p role="alert">Your debrief hasn’t been saved. Stay here to stop and save it, or discard it before leaving.</p><div className="flex gap-2"><button onClick={() => blocker.reset()}>Stay in workspace</button><button disabled={saving} onClick={() => { recorder.reset(); blocker.proceed(); }}>Discard and leave</button></div></div>}
    {recorder.error && <p role="alert" className="text-red-300">{recorder.error}</p>}{error && <p role="alert" className="text-red-300">{error}</p>}
    {!!saved.length && sessionId && <details className="mt-2"><summary className="cursor-pointer text-sm">Saved debriefs ({saved.length})</summary>{saved.map((item) => <div className="mt-3" key={item.id}><p className="text-xs text-muted-foreground">{item.createdAt} · {item.duration.toFixed(1)} s</p><audio controls preload="none" src={`${sessionUrl(projectId, sessionId)}/debriefs/${item.id}/audio`} /><a className="text-xs underline" href={`${sessionUrl(projectId, sessionId)}/debriefs/${item.id}/context`} target="_blank" rel="noreferrer">Review context timeline</a><AiDebrief projectId={projectId} sessionId={sessionId} debriefId={item.id} /></div>)}</details>}
  </section>;
}
