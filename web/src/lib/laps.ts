/**
 * Lap helpers.
 *
 * Laps arrive from the API in DATA time. Everything the UI does — markers on
 * the scrubber, click-to-seek, the "you are in lap 6" overlay — happens in
 * VIDEO time. The transform is a single addition:
 *
 *     video_t = data_t + syncOffsetSeconds
 *
 * ...but getting it backwards is silent and confusing, so no component does the
 * arithmetic itself. They call `toVideoLaps(laps, offset)` once and then only
 * ever see video time.
 */

import type { Lap } from "./types";

/** A lap resolved onto the video timeline, plus the flags the UI cares about. */
export type VideoLap = {
  id: string;
  lapNumber: number;
  /** Video-time seconds. */
  startT: number;
  /** Video-time seconds. null when the lap never completed. */
  endT: number | null;
  lapTime: number | null;
  source: "telemetry" | "manual";
  isBest: boolean;
  /**
   * The first block, which began before logging did. Its elapsed time is real
   * but it isn't a lap time — nobody crossed the line to start it.
   */
  isOutLap: boolean;
  /** Far quicker than the median lap — a beacon or counter fault, not a hero lap. */
  isSuspicious: boolean;
};

/**
 * Slide laps onto the video timeline.
 *
 * The classification flags (best / out lap / suspicious) come from the server,
 * which sees the whole set at once — see `wireLaps` in server/src/wire.ts. This
 * function only does the time transform, so the panel, the scrubber markers and
 * the exported markers can never disagree about which lap was quickest.
 */
export function toVideoLaps(laps: Lap[], syncOffsetSeconds: number): VideoLap[] {
  return [...laps]
    .sort((a, b) => a.startT - b.startT)
    .map((l) => ({
      id: l.id,
      lapNumber: l.lapNumber,
      startT: l.startT + syncOffsetSeconds,
      endT: l.endT === null ? null : l.endT + syncOffsetSeconds,
      lapTime: l.lapTime,
      source: l.source,
      isBest: l.isBest,
      isOutLap: l.isOutLap,
      isSuspicious: l.isSuspicious,
    }));
}

/** Index of the lap containing a video time, or -1. */
export function lapIndexAt(laps: VideoLap[], videoT: number): number {
  for (let i = 0; i < laps.length; i++) {
    const l = laps[i]!;
    // An open final lap runs to the end of the video.
    const end = l.endT ?? Infinity;
    if (videoT >= l.startT && videoT < end) return i;
  }
  return -1;
}

export function lapAt(laps: VideoLap[], videoT: number): VideoLap | null {
  const i = lapIndexAt(laps, videoT);
  return i < 0 ? null : laps[i]!;
}

/**
 * The lap boundary to jump to for prev/next.
 *
 * "Previous" restarts the current lap when you're more than a moment into it —
 * the same behaviour as a music player's back button — and only steps to the
 * lap before when you're already near the start.
 */
export function prevLapStart(laps: VideoLap[], videoT: number): number | null {
  const i = lapIndexAt(laps, videoT);
  if (i < 0) {
    const before = laps.filter((l) => l.startT < videoT);
    return before.length > 0 ? before[before.length - 1]!.startT : null;
  }
  const cur = laps[i]!;
  if (videoT - cur.startT > 1.5) return cur.startT;
  return i > 0 ? laps[i - 1]!.startT : cur.startT;
}

export function nextLapStart(laps: VideoLap[], videoT: number): number | null {
  const next = laps.find((l) => l.startT > videoT + 0.01);
  return next ? next.startT : null;
}

/**
 * Cumulative distance in metres along the GPS trace, by haversine between
 * consecutive fixes. Used for the distance-domain x-axis and the track map.
 *
 * Returns a same-length array so it indexes exactly like the sample arrays.
 * Gaps (a dropped fix) contribute zero rather than a jump to null island.
 */
export function cumulativeDistance(lat: Float64Array, lon: Float64Array): Float64Array {
  const n = Math.min(lat.length, lon.length);
  const out = new Float64Array(n);
  if (n === 0) return out;
  const R = 6371000; // mean Earth radius, metres
  const rad = Math.PI / 180;
  let acc = 0;
  let prevLat = NaN;
  let prevLon = NaN;
  for (let i = 0; i < n; i++) {
    const la = lat[i]!;
    const lo = lon[i]!;
    const valid = Number.isFinite(la) && Number.isFinite(lo) && (la !== 0 || lo !== 0);
    if (valid && Number.isFinite(prevLat)) {
      const dLat = (la - prevLat) * rad;
      const dLon = (lo - prevLon) * rad;
      const sinLat = Math.sin(dLat / 2);
      const sinLon = Math.sin(dLon / 2);
      const a =
        sinLat * sinLat +
        Math.cos(prevLat * rad) * Math.cos(la * rad) * sinLon * sinLon;
      const step = 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
      // A single fix jumping >200 m at typical sample rates is a GPS glitch,
      // not a teleport. Skip it rather than poisoning the whole axis.
      if (step < 200) acc += step;
    }
    prevLat = valid ? la : NaN;
    prevLon = valid ? lo : NaN;
    out[i] = acc;
  }
  return out;
}
