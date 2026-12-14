import { useEffect, useRef, useState } from "react";
import { decodeArray, decodeSession, responseField, type Session } from "@stint/shared";
import { coachingRequest, errorMessage, postJson, sessionBase } from "../lib/coaching-api";

type LoggerSession = { filename: string; driver: string; track: string; date: string; time: string; laps: number };
function loggerSession(value: unknown): LoggerSession {
  const field = (name: string) => { const result = responseField(value, name); if (typeof result !== "string") throw new Error("Invalid logger session"); return result; };
  const laps = responseField(value, "laps"); if (typeof laps !== "number" || !Number.isFinite(laps)) throw new Error("Invalid logger lap count");
  return { filename: field("filename"), driver: field("driver"), track: field("track"), date: field("date"), time: field("time"), laps };
}
export function SessionImport({ projectId, onImported }: { projectId: string; onImported: (session: Session) => void }) {
  const [name, setName] = useState(""), [driver, setDriver] = useState(""), [track, setTrack] = useState("");
  const [host, setHost] = useState("10.0.0.1"), [deviceSessions, setDeviceSessions] = useState<LoggerSession[]>([]);
  const [telemetry, setTelemetry] = useState<File | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<string | null>(null), [error, setError] = useState<string | null>(null);
  const operation = useRef<AbortController | null>(null);
  useEffect(() => () => operation.current?.abort(), []);
  async function run(label: string, action: (signal: AbortSignal) => Promise<void>) {
    if (operation.current) return;
    const controller = new AbortController(); operation.current = controller; setBusy(label); setError(null);
    try { await action(controller.signal); } catch (error) { setError(controller.signal.aborted ? "Operation cancelled" : errorMessage(error)); }
    finally { operation.current = null; setBusy(null); }
  }
  async function createSession(signal: AbortSignal) {
    let result: unknown;
    if (telemetry) {
      const form = new FormData();
      form.append("name", name.trim() || telemetry.name.replace(/\.[^.]+$/, ""));
      form.append("driverName", driver);
      form.append("track", track);
      form.append("data", telemetry);
      result = await coachingRequest(`${sessionBase(projectId)}/import`, { method: "POST", body: form, signal });
    } else {
      result = await postJson(sessionBase(projectId), { name, driverName: driver, track }, signal);
    }
    onImported(decodeSession(responseField(result, "session")));
    clearTelemetry();
  }
  function clearTelemetry() {
    setTelemetry(null);
    if (fileInput.current) fileInput.current.value = "";
  }
  return <section className="coach-card space-y-3" aria-label="New session">
    <h2 className="text-lg font-medium text-balance">New session</h2>
    <form className="space-y-3" onSubmit={(event) => {
      event.preventDefault();
      if (telemetry || name.trim()) void run(telemetry ? "Importing telemetry…" : "Creating session…", createSession);
    }}>
    <label>Session name<input value={name} onChange={(e) => setName(e.target.value)} placeholder="Morning practice" /></label>
    <div className="grid grid-cols-2 gap-3">
      <label>Driver<input value={driver} onChange={(e) => setDriver(e.target.value)} placeholder="Driver name" /></label>
      <label>Track / layout<input value={track} onChange={(e) => setTrack(e.target.value)} placeholder="Track and layout" /></label>
    </div>
    <label>Telemetry file <span className="text-xs">(optional)</span><input ref={fileInput} type="file" accept=".csv,.tsv,.txt,.xrk,.xrz,.drk" disabled={!!busy} onChange={(event) => {
      setTelemetry(event.target.files?.[0] ?? null);
    }} /></label>
    {telemetry && <button type="button" disabled={!!busy} onClick={clearTelemetry}>Remove file</button>}
    <button className="coach-primary" type="submit" disabled={!!busy || !(telemetry || name.trim())}>{telemetry ? "Import session" : "Create session"}</button>
    </form>
    <details className="border-t border-border pt-3">
      <summary className="cursor-pointer">Download from MyChron</summary>
      <p className="text-sm text-muted-foreground my-3 text-pretty">Join the logger’s Wi-Fi first and close other logger apps. This connection still needs testing on a MyChron 6 2T.</p>
      <label>Logger IP<input value={host} onChange={(e) => setHost(e.target.value)} inputMode="decimal" /></label>
      <button type="button" disabled={!!busy} onClick={() => void run("Reading the logger…", async (signal) => {
        const result = await postJson(`${sessionBase(projectId)}/device/list`, { host }, signal);
        setDeviceSessions(decodeArray(responseField(result, "sessions"), loggerSession));
      })}>List recorded sessions</button>
      <ul className="space-y-2 mt-3">{deviceSessions.map((session) => <li key={session.filename}>
        <button type="button" disabled={!!busy} onClick={() => void run("Downloading session…", async (signal) => {
          const result = await postJson(`${sessionBase(projectId)}/device/download`, { host, filename: session.filename, name: name || `${session.date} ${session.time}`, driverName: driver || session.driver, track: track || session.track }, signal);
          onImported(decodeSession(responseField(result, "session")));
        })}>Download {session.filename} · {session.laps} laps · {session.driver}</button>
      </li>)}</ul>
    </details>
    {busy && <div role="status">{busy} <button type="button" onClick={() => operation.current?.abort()}>Cancel</button></div>}
    {error && <p role="alert" className="text-red-300 text-pretty">{error}</p>}
  </section>;
}
