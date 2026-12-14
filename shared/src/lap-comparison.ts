import type { ParsedTelemetry, ChannelKey } from "./telemetry.js";

export type LapSeries = { times: Float64Array; elapsed: Float64Array; progress: Float64Array; distance: number; channels: Partial<Record<ChannelKey, Float64Array>> };
export type LapSeriesResult = { kind: "ready"; series: LapSeries } | { kind: "unavailable"; reason: string };

/** Linear interpolation without extrapolation. Exact end points stay exact. */
export function interpolateSeries(x: ArrayLike<number>, y: ArrayLike<number>, at: number): number | null {
  if (!x.length || x.length !== y.length || at < x[0]! || at > x[x.length - 1]! || !Number.isFinite(at)) return null;
  // A stopped kart can repeat its final distance. At the finish, retain the
  // actual end timestamp instead of selecting the first sample at that distance.
  if (at === x[x.length - 1]) { const last = y[y.length - 1]; return last !== undefined && Number.isFinite(last) ? last : null; }
  let low = 0, high = x.length - 1;
  while (low < high) { const middle = Math.floor((low + high) / 2); if (x[middle]! < at) low = middle + 1; else high = middle; }
  const right = y[low];
  if (right === undefined || !Number.isFinite(right)) return null;
  if (x[low] === at || low === 0) return right;
  const left = y[low - 1];
  if (left === undefined || !Number.isFinite(left)) return null;
  return left + (right - left) * (at - x[low - 1]!) / (x[low]! - x[low - 1]!);
}

/**
 * Explicit first comparison method: speed-integrated distance normalized to each
 * lap's length. This preserves measured elapsed times, but is NOT GPS-position
 * alignment or a claim of RaceStudio agreement. Reject gaps instead of inventing
 * distance through missing samples. Every session has its own channel arrays.
 */
export function lapSeries(parsed: ParsedTelemetry, window: { startT: number; endT: number | null }): LapSeriesResult {
  const start = window.startT, end = window.endT;
  if (end === null || end <= start || start < parsed.t[0]! || end > parsed.t[parsed.t.length - 1]!) return { kind: "unavailable", reason: "Choose a complete lap covered by the recording" };
  if (!parsed.series.speed) return { kind: "unavailable", reason: "A speed channel is needed to compare lap progress" };
  for (let i = 1; i < parsed.t.length; i++) {
    if (parsed.t[i]! > start && parsed.t[i - 1]! < end && parsed.t[i]! - parsed.t[i - 1]! > 2) return { kind: "unavailable", reason: "Speed data has a gap; a distance comparison would be misleading" };
  }
  const times = Float64Array.from([start, ...parsed.t.filter((t) => t > start && t < end), end]);
  const channels: LapSeries["channels"] = {};
  for (const channel of parsed.channels) channels[channel.key] = Float64Array.from(times, (t) => interpolateSeries(parsed.t, channel.values, t) ?? NaN);
  const speed = channels.speed;
  if (!speed) return { kind: "unavailable", reason: "No speed samples in this lap" };
  const distance = new Float64Array(times.length);
  for (let i = 1; i < times.length; i++) {
    const dt = times[i]! - times[i - 1]!, previous = speed[i - 1]!, current = speed[i]!;
    if (dt > 2 || !Number.isFinite(previous) || !Number.isFinite(current) || previous < 0 || current < 0) return { kind: "unavailable", reason: "Speed data has a gap; a distance comparison would be misleading" };
    distance[i] = distance[i - 1]! + (previous + current) / 7.2 * dt;
  }
  const length = distance[distance.length - 1] ?? 0;
  if (length < 1) return { kind: "unavailable", reason: "This lap has no usable travelled distance" };
  return { kind: "ready", series: { times, elapsed: Float64Array.from(times, (t) => t - start), progress: Float64Array.from(distance, (d) => d / length * 100), distance: length, channels } };
}
export function deltaAtProgress(main: LapSeries, reference: LapSeries, progress: number): number | null {
  const a = interpolateSeries(main.progress, main.elapsed, progress), b = interpolateSeries(reference.progress, reference.elapsed, progress);
  return a === null || b === null ? null : a - b;
}
