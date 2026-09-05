import { sampleIndexAt } from "@stint/shared/telemetry";
export type Trace = { idx: Int32Array; x: Float64Array; elapsed: Float64Array };
export type Axis = "time" | "dist";
export type Scope = "session" | "lap";
export function buildTrace(t: Float64Array, distance: Float64Array | null, window: { start: number; end: number | null } | null, axis: Axis): Trace | null {
  if (!t.length) return null;
  const a = window ? sampleIndexAt(t, window.start) : 0;
  const b = window ? sampleIndexAt(t, window.end ?? Infinity) : t.length - 1;
  if (b <= a) return null;
  const idx = Int32Array.from({ length: b - a + 1 }, (_, i) => a + i);
  const elapsed = Float64Array.from(idx, (i) => t[i]! - t[a]!);
  const x = Float64Array.from(idx, (i) => axis === "dist" && distance ? distance[i]! - distance[a]! : window ? t[i]! - t[a]! : t[i]!);
  return { idx, x, elapsed };
}
function interpolate(trace: Trace, at: (i: number) => number | undefined, x: number): number | null {
  const k = sampleIndexAt(trace.x, x);
  if (k < 0 || x < trace.x[0]! || x > trace.x[trace.x.length - 1]!) return null;
  const neighbor = trace.x[k]! <= x ? Math.min(trace.x.length - 1, k + 1) : Math.max(0, k - 1);
  const a = at(k), b = at(neighbor);
  if (a === undefined || b === undefined || !Number.isFinite(a) || !Number.isFinite(b)) return null;
  const width = trace.x[neighbor]! - trace.x[k]!;
  return width === 0 ? a : a + (b - a) * (x - trace.x[k]!) / width;
}
export function valueAtX(trace: Trace, values: Float64Array, x: number) { return interpolate(trace, (i) => values[trace.idx[i]!], x); }
export function elapsedAtX(trace: Trace, x: number) { return interpolate(trace, (i) => trace.elapsed[i], x); }
