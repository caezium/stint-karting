import { limitText } from "./text.js";
export type FrameRate = { numerator: number; denominator: number };
export type Marker = { t: number; name: string; body: string; kind: "Comment" | "Lap" | "Chapter" };
export const framesAt = (seconds: number, rate: FrameRate) => Math.round(seconds * rate.numerator / rate.denominator);
export const frameTime = (frames: number, rate: FrameRate) => `${frames * rate.denominator}/${rate.numerator}s`;
export function timecode(frames: number, rate: FrameRate): string {
  // Non-drop-frame timecode: frame count uses the exact rational rate, while
  // the displayed frame field rolls over at the nominal integer frame count.
  const fps = Math.round(rate.numerator / rate.denominator);
  const values = [Math.floor(frames / (3600 * fps)), Math.floor(frames / (60 * fps)) % 60, Math.floor(frames / fps) % 60, frames % fps];
  return values.map((n) => String(n).padStart(2, "0")).join(":");
}
export function xmlText(text: string): string {
  return text.replace(/[^\u0009\u000a\u000d\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu, "")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/\n/g, "&#10;");
}
export function markersXml(markers: Marker[], rate: FrameRate, totalFrames: number): string {
  return markers.flatMap((marker) => {
    const frame = framesAt(marker.t, rate);
    if (marker.t < 0 || frame < 0 || frame >= totalFrames) return [];
    const value = limitText(`${marker.name}${marker.body ? `: ${marker.body}` : ""}`, 200);
    return [`<marker start="${frameTime(frame, rate)}" duration="${frameTime(1, rate)}" value="${xmlText(value)}" note="${xmlText(marker.body)}"/>`];
  }).join("\n");
}
export function csvCell(text: string): string {
  const safe = /^[\s]*[=+@-]/.test(text) ? `'${text}` : text;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}
