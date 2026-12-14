import type { Lap } from "./contracts.js";

export type SessionLap = Omit<Lap, "clipId"> & { sessionId: string };
export type Session = {
  id: string; projectId: string; name: string; driverId: string | null; driverName: string | null;
  track: string; createdAt: string; originalName: string | null;
  data: { kind: "none" } | { kind: "ready"; duration: number; rowCount: number } | { kind: "unconverted"; reason: string };
};
export type SourceFrame = { recordingId: string; sourceTime: number };
export type ReviewContext = { dataTime: number; lapId: string | null; reference: { sessionId: string; lapId: string } | null; video: SourceFrame | null };
export type HistoryEntry = {
  id: string; sessionId: string; kind: "note" | "setup" | "reflection"; body: string;
  context: ReviewContext | null; effectiveAt: string | null; createdAt: string; updatedAt: string;
  source: { debriefId: string; sessionId: string } | null;
};
export type ExcerptSegment = { sourceId: string; sourceStart: number; duration: number; outputStart: number; dataStart: number };
export type SessionRecording = {
  id: string; sessionId: string; name: string; available: boolean; duration: number;
  source: { kind: "external"; offset: number } | { kind: "excerpt"; segments: ExcerptSegment[] };
};
export type CoachingWorkspace = { session: Session; laps: SessionLap[]; entries: HistoryEntry[]; recordings: SessionRecording[] };

/** Source and logger clocks remain separate, including after a montage. */
export function dataToRecording(recording: SessionRecording, dataTime: number): number | null {
  if (recording.source.kind === "external") {
    const time = dataTime + recording.source.offset;
    return time >= 0 && time <= recording.duration ? time : null;
  }
  const part = recording.source.segments.find((s) => dataTime >= s.dataStart && dataTime < s.dataStart + s.duration);
  return part ? part.outputStart + dataTime - part.dataStart : null;
}
export function recordingToData(recording: SessionRecording, videoTime: number): number | null {
  if (recording.source.kind === "external") return videoTime - recording.source.offset;
  const part = recording.source.segments.find((s) => videoTime >= s.outputStart && videoTime < s.outputStart + s.duration);
  return part ? part.dataStart + videoTime - part.outputStart : null;
}

/** Anchor even an excerpt's notes to its original camera recording. */
export function recordingToSource(recording: SessionRecording, videoTime: number): SourceFrame | null {
  if (videoTime < 0 || videoTime > recording.duration || !Number.isFinite(videoTime)) return null;
  if (recording.source.kind === "external") return { recordingId: recording.id, sourceTime: videoTime };
  const part = recording.source.segments.find((s) => videoTime >= s.outputStart && videoTime < s.outputStart + s.duration);
  return part ? { recordingId: part.sourceId, sourceTime: part.sourceStart + videoTime - part.outputStart } : null;
}
/** Locate an original frame in either its source or a retained selection. */
export function sourceToRecording(recording: SessionRecording, frame: SourceFrame): number | null {
  if (frame.recordingId === recording.id) return frame.sourceTime >= 0 && frame.sourceTime <= recording.duration ? frame.sourceTime : null;
  if (recording.source.kind === "external") return null;
  const part = recording.source.segments.find((s) => s.sourceId === frame.recordingId && frame.sourceTime >= s.sourceStart && frame.sourceTime < s.sourceStart + s.duration);
  return part ? part.outputStart + frame.sourceTime - part.sourceStart : null;
}
