import { Router } from "express";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createHash } from "node:crypto";
import { basename, extname, isAbsolute, join } from "node:path";
import { closeSync, fstatSync, mkdtempSync, openSync, readSync, statSync, writeFileSync } from "node:fs";
import { nanoid } from "nanoid";
import type { ExcerptSegment, SessionRecording } from "@stint/shared";
import { db } from "../db.js";
import { dbNumber, dbString, getSession } from "../coaching-store.js";
import { HttpError, param } from "../http.js";
import { number, object, text } from "../validation.js";
import { Upload, filePath } from "../files.js";
import { UPLOAD_DIR } from "../storage.js";
import { probeVideo } from "../probe.js";
import { streamOpenedMedia } from "../media.js";
import { requireLocal } from "../local-access.js";

const exec = promisify(execFile);
function fingerprint(fd: number): string {
  const info = fstatSync(fd);
  if (!info.isFile()) throw new HttpError(400, "Choose a video file");
  const hash = createHash("sha256").update(String(info.size));
  const buffer = Buffer.alloc(Math.min(65536, info.size));
  hash.update(buffer.subarray(0, readSync(fd, buffer, 0, buffer.length, 0)));
  hash.update(buffer.subarray(0, readSync(fd, buffer, 0, buffer.length, Math.max(0, info.size - buffer.length))));
  return hash.digest("hex");
}
function openSource(path: string, expected?: string): { fd: number; fingerprint: string } {
  if (!isAbsolute(path) || !/\.(mp4|mov|m4v|webm|mkv)$/i.test(path)) throw new HttpError(400, "Choose an absolute path to an onboard video");
  let fd: number;
  try { fd = openSync(path, "r"); } catch { throw new HttpError(404, "Source footage is unavailable. Reconnect the card or relink the file."); }
  try {
    const identity = fingerprint(fd);
    if (expected && identity !== expected) throw new HttpError(409, "This is a different recording. Link it as a new source instead.");
    return { fd, fingerprint: identity };
  } catch (error) { closeSync(fd); throw error; }
}
function parseSegments(raw: unknown): ExcerptSegment[] {
  if (!Array.isArray(raw)) throw new Error("Invalid stored excerpt mapping");
  return raw.map((item: unknown) => {
    const value = object(item);
    return { sourceId: dbString(value.sourceId), sourceStart: dbNumber(value.sourceStart), duration: dbNumber(value.duration), outputStart: dbNumber(value.outputStart), dataStart: dbNumber(value.dataStart) };
  });
}
export function recordings(sessionId: string): SessionRecording[] {
  return db.prepare("SELECT * FROM session_recordings WHERE session_id=? ORDER BY rowid").all(sessionId).map((row) => {
    let available = false;
    try {
      const path = row.external_path ? dbString(row.external_path) : filePath("video", dbString(row.owned_file));
      const opened = openSource(path, row.external_path ? dbString(row.fingerprint) : undefined); closeSync(opened.fd); available = true;
    } catch { /* Notes and telemetry stay available when removable footage is gone. */ }
    return { id: dbString(row.id), sessionId, name: dbString(row.name), duration: dbNumber(row.duration), available,
      source: row.external_path ? { kind: "external", offset: dbNumber(row.offset) } : { kind: "excerpt", segments: parseSegments(JSON.parse(dbString(row.segments_json))) } };
  });
}

export const recordingRouter = Router({ mergeParams: true });
recordingRouter.use((req, _res, next) => {
  requireLocal(req);
  if (!req.auth) throw new HttpError(403, "Owner access required");
  getSession(req.auth.project.id, param(req, "sessionId")); next();
});
async function chooseOnboard(): Promise<string> {
  if (process.platform !== "darwin") throw new HttpError(400, "Paste the source path on this platform");
  try {
    const { stdout } = await exec("osascript", ["-e", 'POSIX path of (choose file with prompt "Open onboard footage in place — Stint will not copy it")'], { timeout: 120000, maxBuffer: 8192 });
    return stdout.trim();
  } catch { throw new HttpError(400, "No onboard file was selected"); }
}
async function linkSource(sessionId: string, path: string) {
  const source = openSource(path); closeSync(source.fd);
  const metadata = await probeVideo(path);
  if (!metadata.duration) throw new HttpError(422, "A readable video and ffprobe are required to link footage");
  db.prepare("INSERT INTO session_recordings (id,session_id,name,external_path,fingerprint,duration) VALUES (?,?,?,?,?,?)")
    .run(nanoid(12), sessionId, basename(path), path, source.fingerprint, metadata.duration);
}
recordingRouter.post("/choose", async (req, res) => { await linkSource(param(req, "sessionId"), await chooseOnboard()); res.json({ recordings: recordings(param(req, "sessionId")) }); });
recordingRouter.post("/link", async (req, res) => { await linkSource(param(req, "sessionId"), text(object(req.body).path, "Source path", 4096)); res.json({ recordings: recordings(param(req, "sessionId")) }); });
function recordingRow(sessionId: string, id: string) {
  const row = db.prepare("SELECT * FROM session_recordings WHERE session_id=? AND id=?").get(sessionId, id);
  if (!row) throw new HttpError(404, "Recording not found"); return row;
}
recordingRouter.get("/:recordingId/video", (req, res) => {
  const row = recordingRow(param(req, "sessionId"), param(req, "recordingId"));
  const path = row.external_path ? dbString(row.external_path) : filePath("video", dbString(row.owned_file));
  const opened = openSource(path, row.external_path ? dbString(row.fingerprint) : undefined);
  const mime = extname(path).toLowerCase() === ".webm" ? "video/webm" : extname(path).toLowerCase() === ".mov" ? "video/quicktime" : "video/mp4";
  streamOpenedMedia(req, res, opened.fd, mime);
});
recordingRouter.patch("/:recordingId/sync", (req, res) => {
  const row = recordingRow(param(req, "sessionId"), param(req, "recordingId"));
  if (!row.external_path) throw new HttpError(400, "A kept excerpt uses its saved source timing");
  db.prepare("UPDATE session_recordings SET offset=? WHERE id=?").run(number(object(req.body).offset, "Video offset", -86400, 86400), dbString(row.id));
  res.json({ recordings: recordings(param(req, "sessionId")) });
});
recordingRouter.post("/:recordingId/relink", async (req, res) => {
  const row = recordingRow(param(req, "sessionId"), param(req, "recordingId"));
  if (!row.external_path) throw new HttpError(400, "Only external source footage can be relinked");
  const body = object(req.body ?? {}), path = body.path === undefined ? await chooseOnboard() : text(body.path, "Source path", 4096);
  const opened = openSource(path, dbString(row.fingerprint)); closeSync(opened.fd);
  db.prepare("UPDATE session_recordings SET external_path=? WHERE id=?").run(path, dbString(row.id));
  res.json({ recordings: recordings(param(req, "sessionId")) });
});

recordingRouter.post("/:recordingId/keep", async (req, res) => {
  const row = recordingRow(param(req, "sessionId"), param(req, "recordingId")), body = object(req.body);
  if (!row.external_path) throw new HttpError(400, "Select an original recording to keep excerpts");
  if (!Array.isArray(body.ranges) || !body.ranges.length || body.ranges.length > 30) throw new HttpError(400, "Choose between 1 and 30 ranges");
  const duration = dbNumber(row.duration), path = dbString(row.external_path), offset = dbNumber(row.offset);
  const ranges = body.ranges.map((raw: unknown) => { const range = object(raw), start = number(range.start, "Range start", 0, duration), length = number(range.duration, "Range duration", 0.04, duration); if (start + length > duration + 0.001) throw new HttpError(400, "Range exceeds source footage"); return { start, duration: length }; });
  if (ranges.reduce((sum, range) => sum + range.duration, 0) > 3600) throw new HttpError(400, "Keep at most one hour per selection");
  const opened = openSource(path, dbString(row.fingerprint)); closeSync(opened.fd);
  const directory = mkdtempSync(join(UPLOAD_DIR, "excerpt-")), output = join(directory, "kept.mp4");
  const staged = new Upload({ path: output, originalname: "kept.mp4", size: 0 }, directory);
  const controller = new AbortController(), cancel = () => controller.abort(); res.on("close", cancel);
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(300000)]);
  try {
    const segments: ExcerptSegment[] = []; let outputStart = 0;
    for (const [index, range] of ranges.entries()) {
      const part = join(directory, `part-${index}.mp4`);
      // Keep the first displayed frame at zero. Shifting negative encoder DTS
      // to zero also shifts visible frames and silently invalidates our mapping.
      await exec(process.env.STINT_FFMPEG ?? "ffmpeg", ["-nostdin", "-v", "error", "-ss", String(range.start), "-i", path, "-t", String(range.duration), "-map", "0:v:0", "-map", "0:a:0?", "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-bf", "0", "-pix_fmt", "yuv420p", "-c:a", "aac", part], { signal, maxBuffer: 1024 * 1024 });
      const partInfo = await probeVideo(part);
      if (!partInfo.duration) throw new Error("Could not verify the saved excerpt");
      segments.push({ sourceId: dbString(row.id), sourceStart: range.start, duration: Math.min(range.duration, partInfo.duration), outputStart, dataStart: range.start - offset });
      outputStart += partInfo.duration;
    }
    const concat = join(directory, "parts.txt"); writeFileSync(concat, ranges.map((_, index) => `file 'part-${index}.mp4'`).join("\n") + "\n");
    await exec(process.env.STINT_FFMPEG ?? "ffmpeg", ["-nostdin", "-v", "error", "-copyts", "-f", "concat", "-safe", "1", "-i", concat, "-c", "copy", "-avoid_negative_ts", "disabled", "-movflags", "+faststart", output], { signal, maxBuffer: 1024 * 1024 });
    const info = await probeVideo(output);
    if (!info.duration || !statSync(output).size) throw new Error("The saved video is empty");
    const verifySource = openSource(path, dbString(row.fingerprint)); closeSync(verifySource.fd);
    const filename = staged.publish("video");
    staged.commit(() => db.prepare("INSERT INTO session_recordings (id,session_id,name,owned_file,duration,segments_json) VALUES (?,?,?,?,?,?)")
      .run(nanoid(12), param(req, "sessionId"), text(body.name, "Selection name", 200), filename, info.duration, JSON.stringify(segments)));
    res.status(201).json({ recordings: recordings(param(req, "sessionId")) });
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(422, signal.aborted ? "Saving the selection was cancelled or timed out" : "The selection could not be saved. Check that ffmpeg is installed and the card is still connected.");
  } finally { res.off("close", cancel); staged.cleanup(); }
});
