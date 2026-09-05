import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { HttpError } from "./http.js";

export type VideoMetadata = { duration: number | null; fpsNum: number | null; fpsDen: number | null; width: number | null; height: number | null };
/** Probe the actual media; extension and browser-provided duration aren't a timebase. */
export async function probeVideo(path: string, fallbackDuration: number | null = null): Promise<VideoMetadata> {
  try {
    const { stdout } = await promisify(execFile)(process.env.STINT_FFPROBE ?? "ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=avg_frame_rate,width,height:format=duration", "-of", "json", path], { timeout: 20000, maxBuffer: 1024 * 1024 });
    const data = JSON.parse(stdout) as { streams?: { avg_frame_rate?: string; width?: number; height?: number }[]; format?: { duration?: string } };
    const stream = data.streams?.[0];
    if (!stream) throw new HttpError(400, "The file has no readable video stream");
    const [n, d] = (stream.avg_frame_rate ?? "").split("/").map(Number);
    const validRate = n !== undefined && d !== undefined && Number.isSafeInteger(n) && Number.isSafeInteger(d) && n > 0 && d > 0 && n / d <= 1000;
    const duration = Number(data.format?.duration);
    return { duration: Number.isFinite(duration) && duration > 0 ? duration : fallbackDuration, fpsNum: validRate ? n : null, fpsDen: validRate ? d : null, width: stream.width ?? null, height: stream.height ?? null };
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return { duration: fallbackDuration, fpsNum: null, fpsDen: null, width: null, height: null };
    if (error instanceof HttpError) throw error;
    throw new HttpError(400, "The video could not be read, or probing timed out");
  }
}
