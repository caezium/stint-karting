// Wire-format mappers. Hide internal DB column names from the API surface.

import type { ProjectRow, ClipRow, CommentRow } from "./db.js";

export type Role = "owner" | "guest";

export function wireProject(p: ProjectRow, role: Role) {
  return {
    id: p.id,
    name: p.name,
    description: p.description,
    shareToken: role === "owner" ? p.share_token : null,
    createdAt: p.created_at,
  };
}

export function wireClip(c: ClipRow) {
  return {
    id: c.id,
    projectId: c.project_id,
    name: c.name,
    videoFilename: c.video_filename,
    videoMime: c.video_mime,
    videoSize: c.video_size,
    videoDurationSeconds: c.video_duration_seconds,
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
          channels: c.data_channels_json ? (JSON.parse(c.data_channels_json) as Array<Record<string, unknown>>) : [],
        }
      : null,
    createdAt: c.created_at,
  };
}

export function wireComment(c: CommentRow) {
  return {
    id: c.id,
    clipId: c.clip_id,
    parentCommentId: c.parent_comment_id,
    t: c.t_seconds,
    authorName: c.author_name,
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
