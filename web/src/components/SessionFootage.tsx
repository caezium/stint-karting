import { useEffect, useRef, useState } from "react";
import { dataToRecording, decodeArray, decodeRecording, recordingToData, responseField, sourceToRecording, type CoachingWorkspace, type SessionLap, type SessionRecording } from "@stint/shared";
import { errorMessage, postJson, sessionUrl } from "../lib/coaching-api";

export function SyncedOnboard({ projectId, recording, dataTime, driving = false, playing = false, onTime, onPlaying }: {
  projectId: string; recording: SessionRecording | null; dataTime: number; driving?: boolean; playing?: boolean;
  onTime?: (dataTime: number) => void; onPlaying?: (playing: boolean) => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState<string | null>(null);
  const target = recording ? dataToRecording(recording, dataTime) : null;
  useEffect(() => { setError(null); }, [recording?.id]);
  useEffect(() => {
    const element = video.current; if (!element || !element.readyState) return;
    if (target === null) { element.pause(); return; }
    if (Math.abs(element.currentTime - target) > (driving ? 0.06 : 0.15)) element.currentTime = target;
    if (!driving) {
      if (playing) void element.play().catch(() => setError("Press play to enable this video")); else element.pause();
    }
  }, [target, driving, playing, recording?.id]);
  if (!recording) return <div className="coach-video-empty">Link an onboard video to start reviewing footage.</div>;
  if (!recording.available) return <div className="coach-video-empty">Source footage is unavailable. Reconnect the card or relink it; your telemetry and notes are saved.</div>;
  return <div>
    <video key={recording.id} ref={video} controls={driving} muted={!driving} playsInline preload="metadata" className="coach-video" aria-label={driving ? "Onboard video" : "Reference onboard video"} src={`${sessionUrl(projectId, recording.sessionId)}/recordings/${recording.id}/video`}
      onLoadedMetadata={(event) => {
        if (target === null) return;
        event.currentTarget.currentTime = target;
        if (!driving && playing) void event.currentTarget.play().catch(() => setError("Reference playback could not start"));
      }}
      onTimeUpdate={() => { if (driving && video.current) { const time = recordingToData(recording, video.current.currentTime); if (time !== null) onTime?.(time); } }}
      onPlay={() => { if (driving) onPlaying?.(true); }} onPause={() => { if (driving) onPlaying?.(false); }}
      onError={() => setError("The footage could not be played. Check the card connection and the camera codec.")} />
    {target === null && <p className="text-sm text-muted-foreground">This position is outside the selected footage.</p>}
    {error && <p role="alert" className="text-red-300">{error}</p>}
  </div>;
}

export function FootageControls({ projectId, workspace, recording, lap, dataTime, select, refresh }: {
  projectId: string; workspace: CoachingWorkspace; recording: SessionRecording | null; lap: SessionLap | null;
  dataTime: number; select: (id: string) => void; refresh: () => Promise<void>;
}) {
  const base = `${sessionUrl(projectId, workspace.session.id)}/recordings`;
  const [error, setError] = useState<string | null>(null), [busy, setBusy] = useState(false), [path, setPath] = useState("");
  const [start, setStart] = useState<number | null>(null), [ranges, setRanges] = useState<{ start: number; duration: number }[]>([]), [name, setName] = useState("Selected sections");
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);
  useEffect(() => { setRanges([]); setStart(null); }, [recording?.id]);
  async function run(action: (signal: AbortSignal) => Promise<unknown>) {
    if (controller.current) return; const pending = new AbortController(); controller.current = pending; setBusy(true); setError(null);
    try { await action(pending.signal); await refresh(); } catch (error) { setError(pending.signal.aborted ? "Operation cancelled" : errorMessage(error)); }
    finally { controller.current = null; setBusy(false); }
  }
  function openRecording(endpoint: string, body: unknown) {
    return run(async (signal) => {
      const result = await postJson(endpoint, body, signal);
      const added = decodeArray(responseField(result, "recordings"), decodeRecording).at(-1);
      if (added) select(added.id);
    });
  }
  const source = recording?.source.kind === "external" ? recording.source : null;
  const videoTime = recording && source ? dataToRecording(recording, dataTime) : null;
  function addRange(a: number, b: number) {
    if (!recording || a < 0 || b > recording.duration || b <= a) { setError("The selection must fit inside the source footage."); return; }
    setRanges((previous) => [...previous, { start: a, duration: b - a }]); setError(null);
  }
  return <div className="space-y-3">
    <h3 className="text-lg font-medium">Onboard footage</h3>
    <div className="flex flex-wrap gap-2 items-end">
      {!!workspace.recordings.length && <label className="min-w-0 flex-1 basis-52">Onboard<select disabled={busy} value={recording?.id ?? ""} onChange={(e) => select(e.target.value)}>
        {workspace.recordings.map((item) => <option key={item.id} value={item.id}>{item.name} · {item.source.kind === "excerpt" ? "saved excerpt" : "linked"}{item.available ? "" : " · unavailable"}</option>)}
      </select></label>}
      <button className={recording ? undefined : "coach-primary"} disabled={busy} onClick={() => void openRecording(`${base}/choose`, {})}>Open onboard in place</button>
      {recording && <button disabled={busy} onClick={() => void run(() => refresh())}>Refresh availability</button>}
    </div>
    <details><summary>Open by file path</summary><div className="flex flex-wrap items-end gap-2 mt-2"><label className="min-w-0 flex-1 basis-48">Source path<input value={path} onChange={(e) => setPath(e.target.value)} placeholder="/Volumes/CAMERA/DCIM/onboard.mp4" /></label><button disabled={busy || !path.trim()} onClick={() => void openRecording(`${base}/link`, { path })}>Link source</button></div></details>
    {recording && source && <div className="flex flex-wrap gap-3 items-end">
      <label>Video offset (seconds)<input aria-label="Video offset" type="number" step="0.01" key={`${recording.id}:${source.offset}`} defaultValue={source.offset} onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }} onBlur={(event) => { const offset = event.currentTarget.valueAsNumber; if (!Number.isFinite(offset)) event.currentTarget.value = String(source.offset); else if (offset !== source.offset) void run((signal) => postJson(`${base}/${recording.id}/sync`, { offset }, signal, "PATCH")); }} /></label>
      <p className="text-xs text-muted-foreground max-w-xs">Positive means the camera started before the logger. Notes keep their original telemetry time.</p>
      <button disabled={busy} onClick={() => void run((signal) => postJson(`${base}/${recording.id}/relink`, path.trim() ? { path } : {}, signal))}>Relink same recording</button>
    </div>}
    {recording?.available && source && <details><summary>Keep selected footage</summary><div className="space-y-3 mt-3">
      <div className="flex flex-wrap gap-2">
        <button disabled={busy || videoTime === null} onClick={() => setStart(videoTime)}>Mark start</button>
        <button disabled={busy || start === null || videoTime === null} onClick={() => { if (start !== null && videoTime !== null) addRange(start, videoTime); }}>Add through current position</button>
        <button disabled={busy || !lap || lap.endT === null} onClick={() => { if (lap?.endT != null) addRange(lap.startT + source.offset, lap.endT + source.offset); }}>Add this lap</button>
        <button disabled={busy} onClick={() => { for (const entry of workspace.entries) if (entry.context) { const time = entry.context.video ? sourceToRecording(recording, entry.context.video) : dataToRecording(recording, entry.context.dataTime); if (time !== null && time >= 0 && time < recording.duration) addRange(Math.max(0, time - 3), Math.min(recording.duration, time + 3)); } }}>Add 6 seconds around notes</button>
      </div>
      {start !== null && <p className="text-sm tabular-nums">Marked start: {start.toFixed(2)} s in the source</p>}
      <ol className="space-y-1">{ranges.map((range, i) => <li key={i} className="flex gap-3 items-center tabular-nums">{range.start.toFixed(2)}–{(range.start + range.duration).toFixed(2)} s <button aria-label={`Remove range ${i + 1}`} onClick={() => setRanges((items) => items.filter((_, index) => index !== i))}>Remove</button></li>)}</ol>
      <label>Selection name<input value={name} onChange={(e) => setName(e.target.value)} /></label>
      <button className="coach-primary" disabled={busy || !ranges.length || !name.trim()} onClick={() => void openRecording(`${base}/${recording.id}/keep`, { name, ranges })}>Keep selection on this Mac</button>
      <p className="text-xs text-muted-foreground">Only these ranges are copied. Multiple ranges become one video; the original footage stays on the card.</p>
    </div></details>}
    {busy && <div role="status">Working… <button onClick={() => controller.current?.abort()}>Cancel</button></div>}
    {error && <p role="alert" className="text-red-300">{error}</p>}
  </div>;
}
