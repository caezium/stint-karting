import type { CoachingWorkspace, ExcerptSegment, HistoryEntry, ReviewContext, Session, SessionLap, SessionRecording } from "./coaching.js";

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Expected an object");
  return value as Record<string, unknown>;
}
function string(value: unknown): string { if (typeof value !== "string") throw new Error("Expected text"); return value; }
function number(value: unknown): number { if (typeof value !== "number" || !Number.isFinite(value)) throw new Error("Expected a finite number"); return value; }
function boolean(value: unknown): boolean { if (typeof value !== "boolean") throw new Error("Expected a boolean"); return value; }
const nullableString = (value: unknown) => value === null ? null : string(value);
export function decodeArray<T>(value: unknown, decode: (item: unknown) => T): T[] {
  if (!Array.isArray(value)) throw new Error("Expected a list"); return value.map(decode);
}
export function decodeContext(value: unknown): ReviewContext | null {
  if (value === null) return null;
  const row = record(value), reference = row.reference === null ? null : record(row.reference);
  const video = row.video == null ? null : record(row.video);
  return { dataTime: number(row.dataTime), lapId: nullableString(row.lapId), reference: reference ? { sessionId: string(reference.sessionId), lapId: string(reference.lapId) } : null, video: video ? { recordingId: string(video.recordingId), sourceTime: number(video.sourceTime) } : null };
}
export function decodeSession(value: unknown): Session {
  const row = record(value), data = record(row.data);
  const common = { id: string(row.id), projectId: string(row.projectId), name: string(row.name), driverId: nullableString(row.driverId), driverName: nullableString(row.driverName), track: string(row.track), createdAt: string(row.createdAt), originalName: nullableString(row.originalName) };
  if (data.kind === "none") return { ...common, data: { kind: "none" } };
  if (data.kind === "ready") return { ...common, data: { kind: "ready", duration: number(data.duration), rowCount: number(data.rowCount) } };
  if (data.kind === "unconverted") return { ...common, data: { kind: "unconverted", reason: string(data.reason) } };
  throw new Error("Unknown telemetry state");
}
export function decodeLap(value: unknown): SessionLap {
  const row = record(value);
  if (row.source !== "manual" && row.source !== "telemetry") throw new Error("Unknown lap source");
  return { id: string(row.id), sessionId: string(row.sessionId), lapNumber: number(row.lapNumber), startT: number(row.startT), endT: row.endT === null ? null : number(row.endT), lapTime: row.lapTime === null ? null : number(row.lapTime), source: row.source, isOutLap: boolean(row.isOutLap), isSuspicious: boolean(row.isSuspicious), isBest: boolean(row.isBest), createdAt: string(row.createdAt) };
}
export function decodeEntry(value: unknown): HistoryEntry {
  const row = record(value);
  if (row.kind !== "note" && row.kind !== "setup" && row.kind !== "reflection") throw new Error("Unknown entry kind");
  const source = row.source == null ? null : record(row.source);
  return { id: string(row.id), sessionId: string(row.sessionId), kind: row.kind, body: string(row.body), context: decodeContext(row.context), effectiveAt: nullableString(row.effectiveAt), createdAt: string(row.createdAt), updatedAt: string(row.updatedAt), source: source ? { debriefId: string(source.debriefId), sessionId: string(source.sessionId) } : null };
}
export function decodeSegment(value: unknown): ExcerptSegment {
  const row = record(value);
  return { sourceId: string(row.sourceId), sourceStart: number(row.sourceStart), duration: number(row.duration), outputStart: number(row.outputStart), dataStart: number(row.dataStart) };
}
export function decodeRecording(value: unknown): SessionRecording {
  const row = record(value), source = record(row.source);
  const common = { id: string(row.id), sessionId: string(row.sessionId), name: string(row.name), duration: number(row.duration), available: boolean(row.available) };
  if (source.kind === "external") return { ...common, source: { kind: "external", offset: number(source.offset) } };
  if (source.kind === "excerpt") return { ...common, source: { kind: "excerpt", segments: decodeArray(source.segments, decodeSegment) } };
  throw new Error("Unknown recording source");
}
export function decodeWorkspace(value: unknown): CoachingWorkspace {
  const row = record(value);
  return { session: decodeSession(row.session), laps: decodeArray(row.laps, decodeLap), entries: decodeArray(row.entries, decodeEntry), recordings: decodeArray(row.recordings, decodeRecording) };
}
export function responseField(value: unknown, field: string): unknown { return record(value)[field]; }
