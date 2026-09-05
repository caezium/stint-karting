// Wire-format mappers. Hide internal DB column names from the API surface.

import type { ProjectRow, ClipRow, CommentRow, LapRow, ChapterRow } from "./db.js";

import type { Project, Clip, Comment, Lap, Chapter, Role, ClipDataSummary } from "@stint/shared";
import { existsSync } from "node:fs";
import { filePath } from "./files.js";
export type { Role } from "@stint/shared";

export function wireProject(p: ProjectRow, role: Role): Project {
  return {
    id: p.id,
    name: p.name,
    description: p.description,
    shareToken: role === "owner" ? p.share_token : null,
    createdAt: p.created_at,
  };
}

export function wireClip(c: ClipRow): Clip {
  return {
    id: c.id,
    projectId: c.project_id,
    name: c.name,
    videoFilename: c.video_filename,
    videoMime: c.video_mime,
    videoSize: c.video_size,
    videoDurationSeconds: c.video_duration_seconds,
    videoFrameRate: c.video_fps_num && c.video_fps_den ? { numerator: c.video_fps_num, denominator: c.video_fps_den } : null,
    videoWidth: c.video_width,
    videoHeight: c.video_height,
    videoAvailable: !!c.video_filename && existsSync(filePath("video", c.video_filename)),
    thumbFilename: c.thumb_filename,
    workflowStatus: c.workflow_status as "review" | "rework" | "done",
    sortOrder: c.sort_order,
    data: c.data_filename
      ? {
          filename: c.data_filename,
          mime: c.data_mime ?? "text/csv",
          size: c.data_size ?? 0,
          format: c.data_format as "aim_csv" | "racebox_csv" | "gopro_te" | "generic_csv" | "aim_xrk_unconverted" | null,
          rowCount: c.data_row_count ?? 0,
          duration: c.data_duration_seconds ?? 0,
          syncOffsetSeconds: c.data_sync_offset_seconds,
          channels: c.data_channels_json ? (JSON.parse(c.data_channels_json) as ClipDataSummary["channels"]) : [],
        }
      : null,
    createdAt: c.created_at,
  };
}

/**
 * Serialize a clip's laps, deriving the flags that only make sense across the
 * whole set. Always go through this rather than mapping rows one at a time —
 * "best lap" is a property of the session, not of a row, and computing it in
 * two places is how the panel and the export end up disagreeing.
 *
 * Three blocks are excluded from best-lap selection, because none of them is a
 * lap measured between two line crossings:
 *
 *   - the first block: logging began mid-lap, so it has no opening crossing
 *   - any incomplete block: recording stopped before the closing crossing
 *   - implausibly fast blocks: a beacon that double-fires or a counter that
 *     skips produces a "lap" far quicker than the driver actually went. Real
 *     data does this. We flag anything more than 15% under the median lap
 *     rather than filtering it out — the row stays visible and says why.
 *
 * Being *slower* than the median is never suspicious; that's just traffic.
 */
export function wireLaps(rows: LapRow[]): Lap[] {
  const sorted = [...rows].sort((a, b) => a.start_t - b.start_t);
  const timeOf = (l: LapRow) => (l.end_t === null ? null : l.end_t - l.start_t);

  // Median over completed, non-out laps.
  const times = sorted
    .filter((l) => !l.is_out_lap)
    .map(timeOf)
    .filter((x): x is number => x !== null && Number.isFinite(x) && x > 0)
    .sort((a, b) => a - b);
  const median = times.length > 0 ? (times[Math.floor((times.length - 1) / 2)]! + times[Math.floor(times.length / 2)]!) / 2 : null;
  const floor = median === null ? null : median * 0.85;

  const suspicious = (l: LapRow, i: number): boolean => {
    if (l.is_out_lap) return false; // the out lap is already tagged as such
    const dt = timeOf(l);
    // Needs at least a few laps before a median means anything.
    if (dt === null || floor === null || times.length < 4) return false;
    return dt < floor;
  };

  const eligible = sorted
    .map((l, i) => (l.is_out_lap || suspicious(l, i) ? null : timeOf(l)))
    .filter((x): x is number => x !== null && Number.isFinite(x) && x > 0);
  const best = eligible.length > 0 ? Math.min(...eligible) : null;

  return sorted.map((l, i) => {
    const dt = timeOf(l);
    const sus = suspicious(l, i);
    return {
      id: l.id,
      clipId: l.clip_id,
      lapNumber: l.lap_number,
      /** Data time — add the clip's syncOffsetSeconds to land on video time. */
      startT: l.start_t,
      endT: l.end_t,
      lapTime: dt,
      source: l.source as "telemetry" | "manual",
      /** Logging began mid-lap; the elapsed time is real but isn't a lap time. */
      isOutLap: l.is_out_lap === 1,
      /** Far quicker than the median — almost certainly a beacon/counter fault. */
      isSuspicious: sus,
      isBest: !l.is_out_lap && !sus && best !== null && dt !== null && dt === best,
      createdAt: l.created_at,
    };
  });
}

export function wireChapter(c: ChapterRow): Chapter {
  return {
    id: c.id,
    clipId: c.clip_id,
    title: c.title,
    /** Video time — chapters are authored against the video, not the logger. */
    startT: c.start_t,
    endT: c.end_t,
    createdAt: c.created_at,
  };
}

export function wireComment(c: CommentRow): Comment {
  return {
    id: c.id,
    clipId: c.clip_id,
    parentCommentId: c.parent_comment_id,
    t: c.t_seconds,
    authorName: c.author_name,
    authorId: c.author_id,
    authorRole: c.author_role as Role,
    body: c.body,
    drawing: c.drawing_json ? JSON.parse(c.drawing_json) : null,
    resolved: c.resolved === 1,
    audio: c.audio_filename
      ? {
          filename: c.audio_filename,
          mime: c.audio_mime ?? "audio/webm",
          size: c.audio_size ?? 0,
          duration: c.audio_duration_seconds ?? 0,
          peaks: c.audio_peaks_json ? (JSON.parse(c.audio_peaks_json) as number[]) : [],
        }
      : null,
    transcript: c.transcript,
    statusTag: c.status_tag as "done" | "important" | null,
    createdAt: c.created_at,
    updatedAt: c.updated_at,
  };
}
