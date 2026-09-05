/**
 * Lap extraction from telemetry.
 *
 * AIM (and RaceBox, and anything that's seen a beacon) ships a `Lap` column
 * that's just a monotonic counter — it increments the instant you cross the
 * line. That's all we need: the lap boundaries are the indices where the
 * counter changes, and the lap time is the delta between consecutive
 * boundaries. No geofencing, no beacon math.
 *
 * Two details worth knowing:
 *
 *   - The first block is almost always the out lap (counter 0) and the last is
 *     almost always the in lap, truncated when you stopped recording. We keep
 *     both, but the last one gets `endT = null` so the UI can render "--"
 *     instead of a lie, exactly like LapInsight does.
 *   - Some loggers start the counter at 0, some at 1. We carry the counter's own
 *     value through here and let the route renumber to 1..n once every lap
 *     (including hand-marked ones) is in the table, so the list reads
 *     consistently however the laps got there.
 */

export type DerivedLap = {
  lapNumber: number;
  isOutLap: boolean;
  /** Data-time seconds at the start of this lap. */
  startT: number;
  /** Data-time seconds at the end. null when the lap never completed. */
  endT: number | null;
};

/**
 * @param t      Sample times (data time, monotonic, starting at 0).
 * @param lapCol The `lap` channel samples, one per t. Non-finite entries are skipped.
 */
export function derivedLapsFromCounter(t: Float64Array, lapCol: Float64Array): DerivedLap[] {
  const n = Math.min(t.length, lapCol.length);
  if (n < 2) return [];

  // Collect (counterValue, startIndex) transitions.
  const marks: { value: number; index: number }[] = [];
  let prev: number | null = null;
  for (let i = 0; i < n; i++) {
    const raw = lapCol[i];
    if (typeof raw !== "number" || !Number.isFinite(raw)) continue;
    if (!Number.isInteger(raw) || raw < 0) continue;
    const v = raw;
    if (prev === null || v !== prev) {
      // A counter that jumps backwards means the logger wrapped or a new
      // session got concatenated. Treat it as a fresh boundary regardless.
      marks.push({ value: v, index: i });
      prev = v;
    }
  }
  if (marks.length === 0) return [];

  const laps: DerivedLap[] = [];
  for (let m = 0; m < marks.length; m++) {
    const cur = marks[m]!;
    const next = marks[m + 1];
    const startT = t[cur.index]!;
    // A lap ends where the next one begins. The final block has no successor,
    // so it's incomplete — the driver was mid-lap when recording stopped.
    const endT = next ? t[next.index]! : null;
    if (endT !== null && endT <= startT) continue; // degenerate, skip
    laps.push({ lapNumber: cur.value, startT, endT, isOutLap: m === 0 || cur.value < marks[m - 1]!.value });
  }
  return laps;
}

/** Lap time in seconds, or null when the lap never completed. */
export function lapTime(l: DerivedLap): number | null {
  return l.endT === null ? null : l.endT - l.startT;
}

/**
 * Drop laps that are obviously not laps.
 *
 * A karting session CSV often opens with the kart sitting in the pit lane while
 * the logger runs, which shows up as a very long "lap 0". We keep it (it's real
 * data and the out lap matters for tyre temps) but we do filter sub-second
 * blocks, which are beacon double-triggers rather than laps.
 */
export function plausibleLaps(laps: DerivedLap[]): DerivedLap[] {
  return laps.filter((l) => {
    const dt = lapTime(l);
    return dt === null || dt >= 1;
  });
}
