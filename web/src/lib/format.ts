export function fmtTime(s: number | null | undefined): string {
  if (s === null || s === undefined || !Number.isFinite(s) || s < 0) return "—";
  const m = Math.floor(s / 60);
  const sec = s - m * 60;
  return `${m.toString().padStart(2, "0")}:${sec.toFixed(1).padStart(4, "0")}`;
}

/** Compact clock used for inline @mentions: "1:39" (no leading zero, no decimal). */
export function fmtClock(s: number | null | undefined): string {
  if (s === null || s === undefined || !Number.isFinite(s) || s < 0) return "0:00";
  const m = Math.floor(s / 60);
  const sec = Math.floor(s - m * 60);
  return `${m}:${sec.toString().padStart(2, "0")}`;
}

/**
 * Lap time to millisecond precision: "0:50.517". Racers read lap times to the
 * thousandth, so this is deliberately more precise than `fmtTime`. An
 * incomplete lap renders as "--" the way a timing screen shows it.
 */
export function fmtLapTime(s: number | null | undefined): string {
  if (s === null || s === undefined || !Number.isFinite(s) || s < 0) return "--";
  const m = Math.floor(s / 60);
  const sec = s - m * 60;
  return `${m}:${sec.toFixed(3).padStart(6, "0")}`;
}

/** Signed delta for lap comparison: "+0.42", "-1.08". */
export function fmtDelta(s: number | null | undefined, digits = 2): string {
  if (s === null || s === undefined || !Number.isFinite(s)) return "—";
  const sign = s > 0 ? "+" : s < 0 ? "−" : "";
  return `${sign}${Math.abs(s).toFixed(digits)}`;
}

export function fmtBytes(n: number | null | undefined): string {
  if (!n || n <= 0) return "—";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(v < 10 ? 1 : 0)} ${units[i]}`;
}

export function fmtDateShort(iso: string): string {
  try {
    const d = new Date(iso.replace(" ", "T") + "Z");
    return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  } catch {
    return iso.slice(0, 10);
  }
}

/** Compact relative time the way flask shows it: "now", "5m", "3h", "10d ago". */
export function fmtRelative(iso: string): string {
  try {
    const then = new Date(iso.replace(" ", "T") + "Z").getTime();
    const sec = Math.max(0, (Date.now() - then) / 1000);
    if (sec < 45) return "now";
    const min = sec / 60;
    if (min < 60) return `${Math.round(min)}m`;
    const hr = min / 60;
    if (hr < 24) return `${Math.round(hr)}h`;
    const day = hr / 24;
    if (day < 7) return `${Math.round(day)}d ago`;
    const wk = day / 7;
    if (wk < 5) return `${Math.round(wk)}w ago`;
    return new Date(then).toLocaleDateString(undefined, { month: "short", day: "numeric" });
  } catch {
    return "";
  }
}
