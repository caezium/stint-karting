import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import "../coaching.css";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { dataToRecording, recordingToData, recordingToSource, sourceToRecording, interpolateSeries, lapSeries, type CoachingWorkspace, type ReviewContext, type Session, type SessionLap } from "@stint/shared";
import { parseTelemetryCsv, type ParsedTelemetry } from "@stint/shared/telemetry";
import { errorMessage, loadSessions, loadWorkspace, postJson, sessionUrl } from "../lib/coaching-api";
import { SessionImport } from "../components/SessionImport";
import { SessionPlots } from "../components/SessionPlots";
import { FootageControls, SyncedOnboard } from "../components/SessionFootage";
import { DebriefHistory } from "../components/DebriefHistory";
import { DebriefRecorder, type ReviewSnapshot } from "../components/DebriefRecorder";

type LoadedSession = { workspace: CoachingWorkspace; parsed: ParsedTelemetry | null };
type Resource = { kind: "loading" } | { kind: "error"; error: string } | { kind: "ready"; id: string; value: LoadedSession; error: string | null };
function useSession(projectId: string, sessionId: string | null) {
  const [resource, setResource] = useState<Resource>({ kind: "loading" });
  const active = useRef<AbortController | null>(null);
  const telemetryCache = useRef<{ id: string; parsed: ParsedTelemetry } | null>(null);
  const refresh = useCallback(async () => {
    if (!sessionId) return;
    active.current?.abort(); const controller = new AbortController(); active.current = controller;
    try {
      const workspace = await loadWorkspace(projectId, sessionId, controller.signal);
      let parsed: ParsedTelemetry | null = null;
      if (workspace.session.data.kind === "ready") {
        if (telemetryCache.current?.id === sessionId) parsed = telemetryCache.current.parsed;
        else {
          const response = await fetch(`${sessionUrl(projectId, sessionId)}/data`, { credentials: "include", signal: controller.signal });
          if (!response.ok) throw new Error("Saved telemetry could not be opened");
          parsed = parseTelemetryCsv(await response.text());
          if (!controller.signal.aborted) telemetryCache.current = { id: sessionId, parsed };
        }
      }
      if (!controller.signal.aborted) setResource({ kind: "ready", id: sessionId, value: { workspace, parsed }, error: null });
    } catch (error) {
      if (!controller.signal.aborted) {
        const message = errorMessage(error);
        setResource((previous) => previous.kind === "ready" && previous.id === sessionId ? { ...previous, error: message } : { kind: "error", error: message });
        throw error;
      }
    }
  }, [projectId, sessionId]);
  useEffect(() => { setResource({ kind: "loading" }); void refresh().catch(() => {}); return () => active.current?.abort(); }, [refresh]);
  return { resource: resource.kind === "ready" && resource.id !== sessionId ? { kind: "loading" as const } : resource, refresh };
}
const lapName = (lap: SessionLap) => `Lap ${lap.lapNumber} · ${lap.lapTime?.toFixed(3) ?? "incomplete"}${lap.isOutLap ? " · out lap" : ""}${lap.isBest ? " · best" : ""}${lap.isSuspicious ? " · check timing" : ""}`;
function preferredLap(laps: SessionLap[], selected: string | null): SessionLap | null { return selected === null ? null : laps.find((lap) => lap.id === selected) ?? laps.find((lap) => lap.isBest) ?? laps.find((lap) => !lap.isOutLap && lap.endT !== null) ?? laps[0] ?? null; }

export function SessionsPage() {
  const { id: projectId = "" } = useParams(); const [params, setParams] = useSearchParams();
  const [sessions, setSessions] = useState<Session[]>([]), [error, setError] = useState<string | null>(null), [snapshot, setSnapshot] = useState<ReviewSnapshot | null>(null);
  const selected = params.get("session") ?? sessions[0]?.id ?? "";
  useEffect(() => { const controller = new AbortController(); void loadSessions(projectId, controller.signal).then(setSessions).catch((error) => { if (!controller.signal.aborted) setError(errorMessage(error)); }); return () => controller.abort(); }, [projectId]);
  function imported(session: Session) { setSessions((items) => [session, ...items.filter((item) => item.id !== session.id)]); setParams({ session: session.id }); }
  return <main className="coach-page min-h-dvh p-4 md:p-6">
    <header className="flex flex-wrap justify-between gap-4 items-center mb-6">
      <div><Link to={`/p/${projectId}`} className="text-muted-foreground text-sm">← Project & clip reviews</Link><h1 className="text-2xl font-medium text-balance mt-1">Coaching workspace</h1></div>
      <DebriefRecorder projectId={projectId} snapshot={snapshot} />
    </header>
    {error && <p role="alert" className="text-red-300 mb-4">{error}</p>}
    <div className="coach-layout">
      <aside className="space-y-4">
        <SessionImport projectId={projectId} onImported={imported} />
        <section className="coach-card"><h2 className="text-lg font-medium text-balance mb-3">Sessions</h2>
          <ul className="space-y-1">{sessions.map((session) => <li key={session.id}><button className="w-full text-left coach-session" aria-current={session.id === selected ? "true" : undefined} onClick={() => setParams({ session: session.id })}>
            <span className="block">{session.name}</span><span className="block text-xs text-muted-foreground">{session.driverName || "Driver not assigned"} · {session.track || "Track not assigned"}</span>
          </button></li>)}</ul>
          {!sessions.length && <p className="text-sm text-muted-foreground">Import telemetry or start a session above.</p>}
        </section>
      </aside>
      {selected ? <SessionReview key={selected} projectId={projectId} sessionId={selected} sessions={sessions} onSnapshot={setSnapshot} /> : <div className="coach-card self-start text-muted-foreground">Your session’s laps, onboard, and debrief will appear here.</div>}
    </div>
  </main>;
}

function SessionReview({ projectId, sessionId, sessions, onSnapshot }: { projectId: string; sessionId: string; sessions: Session[]; onSnapshot: (snapshot: ReviewSnapshot | null) => void }) {
  const current = useSession(projectId, sessionId);
  useEffect(() => { const reload = () => { void current.refresh().catch(() => {}); }; window.addEventListener("stint:history-saved", reload); return () => window.removeEventListener("stint:history-saved", reload); }, [current.refresh]);
  const [referenceId, setReferenceId] = useState(sessionId), [lapId, setLapId] = useState<string | null>(""), [referenceLapId, setReferenceLapId] = useState("");
  const otherReference = useSession(projectId, referenceId === sessionId ? null : referenceId);
  const reference = referenceId === sessionId ? current : otherReference;
  const [progress, setProgress] = useState(0), [fallbackTime, setFallbackTime] = useState(0), [playing, setPlaying] = useState(false);
  const [recordingId, setRecordingId] = useState(""), [referenceRecordingId, setReferenceRecordingId] = useState<string | null>(null);
  const [conversionError, setConversionError] = useState<string | null>(null);
  const value = current.resource.kind === "ready" ? current.resource.value : null;
  const refValue = reference.resource.kind === "ready" ? reference.resource.value : null;
  const lap = preferredLap(value?.workspace.laps ?? [], lapId), refLap = preferredLap(refValue?.workspace.laps ?? [], referenceLapId);
  const mainResult = useMemo(() => value?.parsed && lap ? lapSeries(value.parsed, lap) : null, [value?.parsed, lap]);
  const refResult = useMemo(() => refValue?.parsed && refLap ? lapSeries(refValue.parsed, refLap) : null, [refValue?.parsed, refLap]);
  const main = mainResult?.kind === "ready" ? mainResult.series : null;
  const differentTrack = !!value?.workspace.session.track && !!refValue?.workspace.session.track && value.workspace.session.track.toLowerCase() !== refValue.workspace.session.track.toLowerCase();
  const ref = !differentTrack && refResult?.kind === "ready" ? refResult.series : null;
  const dataTime = main ? interpolateSeries(main.progress, main.times, progress) ?? 0 : fallbackTime;
  const refTime = ref ? interpolateSeries(ref.progress, ref.times, progress) ?? 0 : 0;
  const mainRecording = value?.workspace.recordings.find((item) => item.id === recordingId) ?? value?.workspace.recordings[0] ?? null;
  const refRecordings = main && ref && lap?.id !== refLap?.id ? refValue?.workspace.recordings ?? [] : [];
  const refRecording = referenceRecordingId === ""
    ? null
    : refRecordings.find((item) => item.id === referenceRecordingId)
      ?? refRecordings.find((item) => item.available)
      ?? refRecordings[0]
      ?? null;
  const videoTime = mainRecording ? dataToRecording(mainRecording, dataTime) : null;
  const context = useMemo<ReviewContext>(() => ({ dataTime, lapId: lap && dataTime >= lap.startT && (lap.endT === null || dataTime <= lap.endT) ? lap.id : null,
    reference: refLap && !differentTrack ? { sessionId: referenceId, lapId: refLap.id } : null,
    video: mainRecording && videoTime !== null ? recordingToSource(mainRecording, videoTime) : null }), [dataTime, lap, refLap, differentTrack, referenceId, mainRecording, videoTime]);
  useEffect(() => { onSnapshot(value ? { sessionId, context, playing } : null); }, [sessionId, context, playing, value, onSnapshot]);
  useEffect(() => () => onSnapshot(null), [onSnapshot]);
  function seekData(time: number) {
    if (main && lap && time >= lap.startT && time <= (lap.endT ?? Infinity)) setProgress(interpolateSeries(main.times, main.progress, time) ?? 0);
    else {
      const target = value?.workspace.laps.find((item) => time >= item.startT && (item.endT === null || time <= item.endT));
      const result = value?.parsed && target ? lapSeries(value.parsed, target) : null;
      setLapId(target?.id ?? null);
      if (result?.kind === "ready") setProgress(interpolateSeries(result.series.times, result.series.progress, time) ?? 0);
      setFallbackTime(time);
    }
  }
  if (current.resource.kind === "error") return <p role="alert" className="text-red-300">{current.resource.error}</p>;
  if (!value) return <div role="status" className="coach-card">Opening session…</div>;
  const workspace = value.workspace;
  return <div className="min-w-0 space-y-4">
    <section className="coach-card space-y-3">
      <h2 className="text-xl font-medium text-balance">{workspace.session.name}</h2>
      <p className="text-muted-foreground">{workspace.session.driverName || "Driver not assigned"} · {workspace.session.track || "Track not assigned"}</p>
      {workspace.session.originalName && <a className="underline text-sm" href={`${sessionUrl(projectId, sessionId)}/original`}>Download original telemetry</a>}
      {workspace.session.data.kind === "unconverted" && <div role="status"><p>The original logger file is saved, but conversion is unavailable: {workspace.session.data.reason}</p><button onClick={() => { void postJson(`${sessionUrl(projectId, sessionId)}/convert`, {}).then(() => current.refresh()).catch((error) => setConversionError(errorMessage(error))); }}>Convert saved file</button></div>}
      {conversionError && <p role="alert" className="text-red-300">{conversionError}</p>}
      {current.resource.kind === "ready" && current.resource.error && <p role="alert">{current.resource.error}</p>}
      {workspace.laps.length > 0 && <div className="grid sm:grid-cols-3 gap-3">
        <label>Selected lap<select value={lap?.id ?? ""} onChange={(e) => { setLapId(e.target.value || null); setProgress(0); }}><option value="">Choose a lap</option>{workspace.laps.map((item) => <option value={item.id} key={item.id}>{lapName(item)}</option>)}</select></label>
        <label>Reference session<select value={referenceId} onChange={(e) => { setReferenceId(e.target.value); setReferenceLapId(""); setReferenceRecordingId(null); }}>
          {sessions.map((session) => <option key={session.id} value={session.id}>{session.driverName || "Unknown driver"} · {session.name}</option>)}
        </select></label>
        <label>Reference lap<select disabled={!refValue?.workspace.laps.length} value={refLap?.id ?? ""} onChange={(e) => setReferenceLapId(e.target.value)}><option value="" disabled>{refValue?.workspace.laps.length ? "Choose a lap" : "No laps available"}</option>{refValue?.workspace.laps.map((item) => <option key={item.id} value={item.id}>{lapName(item)}</option>)}</select></label>
      </div>}
      {differentTrack && <p role="alert" className="text-amber-300">These sessions have different track/layout names. Their delta is not compared.</p>}
      {reference.resource.kind === "error" && <p role="alert">{reference.resource.error}</p>}
    </section>
    <section className="coach-card space-y-4" aria-label="Onboard footage">
      <FootageControls projectId={projectId} workspace={workspace} recording={mainRecording} lap={lap} dataTime={dataTime} select={setRecordingId} refresh={current.refresh} />
      <div className={`grid items-start gap-3 ${refRecording ? "xl:grid-cols-2" : ""}`}>
        <div className="min-w-0">
          {refRecording && <p className="mb-2 text-sm">Selected lap · {workspace.session.driverName || workspace.session.name}</p>}
          <SyncedOnboard projectId={projectId} recording={mainRecording} dataTime={dataTime} driving onTime={seekData} onPlaying={setPlaying} />
        </div>
        {refRecording && <div className="min-w-0">
          <p className="mb-2 text-sm">Reference lap · {refValue?.workspace.session.driverName || refValue?.workspace.session.name}</p>
          <SyncedOnboard projectId={projectId} recording={refRecording} dataTime={refTime} playing={playing && !!ref} />
        </div>}
      </div>
      {refRecordings.length > 0 && (
        <label className="max-w-sm">Reference onboard<select value={refRecording?.id ?? ""} onChange={(e) => setReferenceRecordingId(e.target.value)}>
          <option value="">Hide reference footage</option>
          {refRecordings.map((item) => <option key={item.id} value={item.id}>{item.name}{item.available ? "" : " · unavailable"}</option>)}
        </select></label>
      )}
    </section>
    {main ? <SessionPlots main={main} reference={ref} progress={progress} seek={setProgress} /> : <div className="coach-card text-muted-foreground">{mainResult?.kind === "unavailable" ? mainResult.reason : "Import telemetry with lap boundaries to compare laps."}</div>}
    <DebriefHistory key={sessionId} projectId={projectId} sessionId={sessionId} entries={workspace.entries} context={context} refresh={current.refresh} seek={seekData} sourceFrame={(anchor) => {
      const recording = workspace.recordings.find((item) => item.available && sourceToRecording(item, anchor) !== null) ?? workspace.recordings.find((item) => item.id === anchor.recordingId);
      if (recording) {
        const position = sourceToRecording(recording, anchor);
        if (position !== null) { setRecordingId(recording.id); const time = recordingToData(recording, position); if (time !== null) seekData(time); }
      }
    }} />
  </div>;
}
