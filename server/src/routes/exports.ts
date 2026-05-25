import { Router } from "express";
import { db, type CommentRow } from "../db.js";
import { authClip, requireAuth } from "../auth.js";

export const exportsRouter = Router();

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

  const markersXml = comments
    .map((c) => {
      const start = Math.round((c.t_seconds || 0) * fps);
      const note = (c.body || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
      const value = `${c.author_name}: ${c.body}`.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
      return `        <marker start="${start}/${fps}s" duration="1/${fps}s" value="${value.slice(0, 200)}" note="${note}"/>`;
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
  const lines: string[] = ["Marker Name,Description,In,Out,Duration,Marker Type"];
  for (const c of comments) {
    const tc = fmtTimecode(c.t_seconds || 0);
    const cells = [
      `${c.author_name}`,
      c.body.replace(/\n/g, " "),
      tc,
      tc,
      "00:00:00:01",
      "Comment",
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
