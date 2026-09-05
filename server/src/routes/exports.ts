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
type Marker = { t: number; name: string; body: string; kind: "Comment" | "Lap" | "Chapter" };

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
    (m) => Number.isFinite(m.t) && m.t >= 0 && (dur === null || dur <= 0 || m.t <= dur),
  );
}

function fmtTimecode(s: number, fps = 30): string {
  if (!Number.isFinite(s) || s < 0) return "00:00:00:00";
  const total = Math.round(s * fps);
  const h = Math.floor(total / (3600 * fps));
  const m = Math.floor((total / (60 * fps)) % 60);
  const sec = Math.floor((total / fps) % 60);
  const f = total % fps;
  return [h, m, sec, f].map((n) => String(n).padStart(2, "0")).join(":");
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

// FCPXML 1.13 with chapter markers per comment. Premiere/Resolve also import FCPXML.
exportsRouter.get("/:id/markers.fcpxml", authClip, requireAuth, (req, res) => {
  const clip = req.clip!;
  const includeResolved = req.query.include === "resolved";
  const comments = loadComments(clip.id, includeResolved).filter((c) => c.t_seconds !== null);
  const duration = clip.video_duration_seconds || 1;
  const fps = 30;
  const totalFrames = Math.max(1, Math.round(duration * fps));

  const markers: Marker[] = comments.map((c) => ({
    t: c.t_seconds || 0,
    name: c.author_name,
    body: c.body,
    kind: "Comment" as const,
  }));
  if (wantsStructure(req.query.structure)) {
    markers.push(...onVideo([...lapMarkers(clip), ...chapterMarkers(clip)], clip));
  }
  markers.sort((a, b) => a.t - b.t);

  const markersXml = markers
    .map((m) => {
      const start = Math.max(0, Math.round(m.t * fps));
      const value = esc(`${m.name}${m.body ? `: ${m.body}` : ""}`).slice(0, 200);
      return `        <marker start="${start}/${fps}s" duration="1/${fps}s" value="${value}" note="${esc(m.body)}"/>`;
    })
    .join("\n");

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE fcpxml>
<fcpxml version="1.13">
  <resources>
    <format id="r1" name="FFVideoFormat" frameDuration="1/${fps}s"/>
    <asset id="a1" name="${esc(clip.name)}" duration="${totalFrames}/${fps}s" hasVideo="1" format="r1"/>
  </resources>
  <library>
    <event name="${esc(clip.name)}">
      <project name="${esc(clip.name)}">
        <sequence format="r1" duration="${totalFrames}/${fps}s">
          <spine>
            <asset-clip ref="a1" offset="0s" name="${esc(clip.name)}" duration="${totalFrames}/${fps}s">
${markersXml}
            </asset-clip>
          </spine>
        </sequence>
      </project>
    </event>
  </library>
</fcpxml>`;
  res.setHeader("Content-Type", "application/xml; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="${slug(clip.name)}.fcpxml"`);
  res.send(xml);
});

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

// Premiere / Resolve marker CSV (tab-separated, the format Premiere imports from File > Import).
exportsRouter.get("/:id/markers.csv", authClip, requireAuth, (req, res) => {
  const clip = req.clip!;
  const includeResolved = req.query.include === "resolved";
  const comments = loadComments(clip.id, includeResolved).filter((c) => c.t_seconds !== null);
  const markers: Marker[] = comments.map((c) => ({
    t: c.t_seconds || 0,
    name: c.author_name,
    body: c.body,
    kind: "Comment" as const,
  }));
  if (wantsStructure(req.query.structure)) {
    markers.push(...onVideo([...lapMarkers(clip), ...chapterMarkers(clip)], clip));
  }
  markers.sort((a, b) => a.t - b.t);

  const lines: string[] = ["Marker Name,Description,In,Out,Duration,Marker Type"];
  for (const m of markers) {
    const tc = fmtTimecode(Math.max(0, m.t));
    const cells = [
      m.name,
      m.body.replace(/\n/g, " "),
      tc,
      tc,
      "00:00:00:01",
      m.kind,
    ].map(csvCell);
    lines.push(cells.join(","));
  }
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="${slug(clip.name)}.csv"`);
  res.send(lines.join("\n"));
});

function csvCell(s: string): string {
  if (/[",\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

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
    out.push(`[${ts}] ${c.author_name}${c.resolved ? " ✓" : ""}: ${c.body}`);
    const replies = byParent.get(c.id) || [];
    for (const r of replies) {
      if (!includeResolved && r.resolved === 1) continue;
      out.push(`        ↳ ${r.author_name}: ${r.body}`);
    }
  }
  res.setHeader("Content-Type", "text/plain; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="${slug(clip.name)}.txt"`);
  res.send(out.join("\n"));
});
