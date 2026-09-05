import { pathToFileURL } from "node:url";
import { filePath } from "../files.js";
import { probeVideo } from "../probe.js";
import { HttpError } from "../http.js";
import { framesAt, frameTime, timecode, markersXml, xmlText as esc, csvCell, type Marker } from "../exports.js";
import { Router } from "express";
import { db, type CommentRow, type LapRow, type ChapterRow, type ClipRow } from "../db.js";
import { authClip, requireAuth } from "../auth.js";
import { wireLaps } from "../wire.js";

export const exportsRouter = Router();

/** Lap time as racers read it: 0:50.517. Incomplete laps get no time. */
function fmtLap(s: number | null): string {
  if (s === null || !Number.isFinite(s) || s < 0) return "--";
  const m = Math.floor(s / 60);
  return `${m}:${(s - m * 60).toFixed(3).padStart(6, "0")}`;
}

/**
 * Laps and chapters as extra markers, resolved onto the video timeline.
 *
 * Laps live in data time, so they need the clip's sync offset applied before
 * they mean anything to an NLE. Chapters are already video time.
 *
 * A cut of a race weekend wants the lap boundaries as much as the notes — you
 * scrub to "lap 9" in Resolve, not to "07:11".
 */


function lapMarkers(clip: ClipRow): Marker[] {
  const rows = db
    .prepare("SELECT * FROM laps WHERE clip_id = ? ORDER BY start_t ASC")
    .all(clip.id) as LapRow[];
  // Classification (best / out lap / suspicious) comes from the same helper the
  // API and the UI use, so an exported marker can't call a different lap best.
  return wireLaps(rows).map((l) => {
    const tag = l.isOutLap
      ? " (out lap)"
      : l.isSuspicious
        ? " (suspect — beacon fault?)"
        : l.isBest
          ? " (best)"
          : "";
    return {
      t: l.startT + clip.data_sync_offset_seconds,
      name: `Lap ${l.lapNumber}`,
      body: `${fmtLap(l.lapTime)}${tag}`,
      kind: "Lap" as const,
    };
  });
}

function chapterMarkers(clip: ClipRow): Marker[] {
  const rows = db
    .prepare("SELECT * FROM chapters WHERE clip_id = ? ORDER BY start_t ASC")
    .all(clip.id) as ChapterRow[];
  return rows.map((r) => ({
    t: r.start_t,
    name: r.title,
    body: `${fmtTimeShort(r.start_t)} – ${fmtTimeShort(r.end_t)}`,
    kind: "Chapter" as const,
  }));
}

/** True unless the caller asked to leave laps/chapters out. */
function wantsStructure(q: unknown): boolean {
  return String(q ?? "") !== "0";
}

/**
 * Keep only markers that actually land on the video.
 *
 * A sync offset can place early laps before the video started — the logger was
 * running while the camera wasn't. Clamping those to 00:00 would stack several
 * markers on frame one and read as if they all happened there, so drop them.
 */
function onVideo(markers: Marker[], clip: ClipRow): Marker[] {
  const dur = clip.video_duration_seconds;
  return markers.filter(
    (m) => Number.isFinite(m.t) && m.t >= 0 && (dur === null || dur <= 0 || m.t < dur),
  );
}

function fmtTimeShort(s: number): string {
  if (!Number.isFinite(s) || s < 0) return "00:00.0";
  const m = Math.floor(s / 60);
  const sec = s - m * 60;
  return `${m.toString().padStart(2, "0")}:${sec.toFixed(1).padStart(4, "0")}`;
}

function slug(s: string): string {
  return (s || "clip")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 60) || "clip";
}

function loadComments(clipId: string, includeResolved: boolean): CommentRow[] {
  const rows = db
    .prepare("SELECT * FROM comments WHERE clip_id = ? AND parent_comment_id IS NULL ORDER BY t_seconds ASC, created_at ASC")
    .all(clipId) as CommentRow[];
  return includeResolved ? rows : rows.filter((r) => r.resolved === 0);
}

function commentText(comment: CommentRow): string {
  return [comment.body, comment.transcript && comment.transcript !== comment.body ? `Transcript: ${comment.transcript}` : "", comment.audio_filename ? `[Voice note: ${(comment.audio_duration_seconds ?? 0).toFixed(1)}s]` : ""].filter(Boolean).join("\n");
}
function markersFor(clip: ClipRow, includeResolved: boolean, structure: boolean): Marker[] {
  const comments = loadComments(clip.id, includeResolved).filter((comment) => comment.t_seconds !== null);
  const markers: Marker[] = comments.map((comment) => ({ t: comment.t_seconds!, name: comment.author_name, body: commentText(comment), kind: "Comment" }));
  if (structure) markers.push(...lapMarkers(clip), ...chapterMarkers(clip));
  return onVideo(markers, clip).sort((a, b) => a.t - b.t);
}
async function timing(clip: ClipRow) {
  const metadata = clip.video_fps_num && clip.video_fps_den && clip.video_duration_seconds
    ? { fpsNum: clip.video_fps_num, fpsDen: clip.video_fps_den, duration: clip.video_duration_seconds, width: clip.video_width, height: clip.video_height }
    : clip.video_filename ? await probeVideo(filePath("video", clip.video_filename), clip.video_duration_seconds) : null;
  if (!metadata?.fpsNum || !metadata.fpsDen || !metadata.duration) throw new HttpError(422, "Attach a readable video and install ffprobe before exporting frame markers. Text export is available without video.");
  return { rate: { numerator: metadata.fpsNum, denominator: metadata.fpsDen }, duration: metadata.duration, width: metadata.width, height: metadata.height };
}

// FCPXML 1.10 uses an explicit original-media representation and rational times.
exportsRouter.get("/:id/markers.fcpxml", authClip, requireAuth, async (req, res) => {
  const clip = req.clip!;
  const { rate, duration, width, height } = await timing(clip);
  const frames = Math.max(1, Math.ceil(duration * rate.numerator / rate.denominator));
  const markers = markersFor({ ...clip, video_duration_seconds: duration }, req.query.include === "resolved", wantsStructure(req.query.structure));
  const source = req.auth!.role === "owner" ? pathToFileURL(filePath("video", clip.video_filename!)).href : encodeURIComponent(clip.video_filename!);
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE fcpxml>
<fcpxml version="1.10">
  <resources>
    <format id="r1" frameDuration="${frameTime(1, rate)}"${width && height ? ` width="${width}" height="${height}"` : ""}/>
    <asset id="a1" name="${esc(clip.name)}" start="0s" duration="${frameTime(frames, rate)}" hasVideo="1" format="r1">
      <media-rep kind="original-media" src="${esc(source)}"/>
    </asset>
  </resources>
  <library>
    <event name="${esc(clip.name)}">
      <project name="${esc(clip.name)}">
        <sequence format="r1" duration="${frameTime(frames, rate)}" tcStart="0s" tcFormat="NDF">
          <spine>
            <asset-clip ref="a1" offset="0s" start="0s" name="${esc(clip.name)}" duration="${frameTime(frames, rate)}">
${markersXml(markers, rate, frames)}
            </asset-clip>
          </spine>
        </sequence>
      </project>
    </event>
  </library>
</fcpxml>`;
  res.type("application/xml").attachment(`${slug(clip.name)}.fcpxml`).send(xml);
});
exportsRouter.get("/:id/markers.csv", authClip, requireAuth, async (req, res) => {
  const clip = req.clip!;
  const { rate, duration } = await timing(clip);
  const markers = markersFor({ ...clip, video_duration_seconds: duration }, req.query.include === "resolved", wantsStructure(req.query.structure));
  const frames = Math.ceil(duration * rate.numerator / rate.denominator);
  const lines = ["Marker Name,Description,In,Out,Duration,Marker Type"];
  for (const marker of markers) {
    const frame = framesAt(marker.t, rate);
    if (frame >= frames) continue;
    lines.push([marker.name, marker.body, timecode(frame, rate), timecode(frame + 1, rate), "00:00:00:01", marker.kind].map(csvCell).join(","));
  }
  res.type("text/csv").attachment(`${slug(clip.name)}.csv`).send(lines.join("\n"));
});

// Plain text dump (no resolved, threaded grouping).
exportsRouter.get("/:id/comments.txt", authClip, requireAuth, (req, res) => {
  const clip = req.clip!;
  const includeResolved = req.query.include === "resolved";
  const top = loadComments(clip.id, includeResolved);
  const allRows = db.prepare("SELECT * FROM comments WHERE clip_id = ? ORDER BY created_at ASC").all(clip.id) as CommentRow[];
  const byParent = new Map<string, CommentRow[]>();
  for (const r of allRows) {
    if (!r.parent_comment_id) continue;
    if (!byParent.has(r.parent_comment_id)) byParent.set(r.parent_comment_id, []);
    byParent.get(r.parent_comment_id)!.push(r);
  }
  const out: string[] = [`# ${clip.name}`, ""];

  // Lead with the lap table — it's the first thing anyone reading a debrief
  // wants, and it gives every timestamp below it context.
  if (wantsStructure(req.query.structure)) {
    // The lap table lists every lap, including ones that fall outside the video
    // — a debrief still wants the times. Those get "off-video" instead of a
    // timestamp that would point at the wrong frame.
    const laps = lapMarkers(clip);
    const dur = clip.video_duration_seconds;
    if (laps.length > 0) {
      out.push("## Laps", "");
      for (const l of laps) {
        const onScreen = l.t >= 0 && (dur === null || dur <= 0 || l.t <= dur);
        const at = onScreen ? `@${fmtTimeShort(l.t)}` : "off-video";
        out.push(`  ${l.name.padEnd(8)} ${l.body.padEnd(20)} ${at}`);
      }
      out.push("");
    }
    const chapters = chapterMarkers(clip);
    if (chapters.length > 0) {
      out.push("## Chapters", "");
      for (const ch of chapters) out.push(`  ${ch.body}  ${ch.name}`);
      out.push("");
    }
    if (laps.length > 0 || chapters.length > 0) out.push("## Notes", "");
  }

  for (const c of top) {
    const ts = c.t_seconds === null ? "    " : fmtTimeShort(c.t_seconds);
    out.push(`[${ts}] ${c.author_name}${c.resolved ? " ✓" : ""}: ${commentText(c)}`);
    const replies = byParent.get(c.id) || [];
    for (const r of replies) {
      if (!includeResolved && r.resolved === 1) continue;
      out.push(`        ↳ ${r.author_name}: ${commentText(r)}`);
    }
  }
  res.setHeader("Content-Type", "text/plain; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="${slug(clip.name)}.txt"`);
  res.send(out.join("\n"));
});
