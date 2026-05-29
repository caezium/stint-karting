/**
 * Telemetry CSV parser — client side. Mirrors server/src/telemetry.ts so the
 * same file behaves identically on both ends. We re-parse on the client because
 * the chart needs Float32Arrays at full sample rate, and shipping JSON of
 * (e.g.) 60k floats over the wire is wasteful when the raw CSV is half that.
 *
 * Channel matching is the same fuzzy substring approach used by OpenLap's
 * aim_data.py (~/Desktop/OpenLap/aim_data.py), expanded.
 */

export type ChannelKey =
  | "speed"
  | "throttle"
  | "brake"
  | "rpm"
  | "lat"
  | "lon"
  | "alt"
  | "gforce_x"
  | "gforce_y"
  | "gforce_z"
  | "steering"
  | "lap"
  | "egt"
  | "water_temp";

const TIME_PATTERNS = ["time(s)", "session_time", "elapsed", "time_seconds", "timestamp", "time"];

const PATTERNS: Record<ChannelKey, string[]> = {
  speed:       ["gpsspeed", "vehiclespeed", "speed_kmh", "speed_mph", "speed"],
  throttle:    ["throttlepos", "throttle_pos", "tps", "throttle", "accelerator", "gas"],
  brake:       ["brakepress", "brake_press", "brakepos", "brake_pos", "brake"],
  rpm:         ["engine_rpm", "enginerpm", "rpm"],
  lat:         ["gps_latitude", "gps_lat", "latitude", "_lat"],
  lon:         ["gps_longitude", "gps_lon", "longitude", "_lon", "_lng"],
  alt:         ["gps_altitude", "altitude", "_alt", "elev"],
  gforce_x:    ["gps_lonacc", "lonacc", "lon_acc", "accelerometerx", "accelerx", "accel_x", "g_long"],
  gforce_y:    ["gps_latacc", "latacc", "lat_acc", "accelerometery", "accelery", "accel_y", "g_lat"],
  gforce_z:    ["gps_vertacc", "vertaccel", "accelerometerz", "accelerz", "accel_z", "g_vert"],
  steering:    ["steering_angle", "steeringangle", "steering"],
  lap:         ["gps_lapbeacon", "lapbeacon", "gps_lap", "lap_beacon", "lap_number", "lap"],
  egt:         ["exhaust_temp", "egt", "exh_temp"],
  water_temp:  ["water_temp", "h2o_temp", "coolant_temp"],
};

export const CHANNEL_META: Record<ChannelKey, { display: string; unit: string; color: string; group: ChannelGroup }> = {
  speed:      { display: "Speed",      unit: "km/h", color: "#fafafa", group: "speed" },
  throttle:   { display: "Throttle",   unit: "%",    color: "#22c55e", group: "input" },
  brake:      { display: "Brake",      unit: "%",    color: "#ef4444", group: "input" },
  rpm:        { display: "RPM",        unit: "rpm",  color: "#f59e0b", group: "engine" },
  lat:        { display: "Latitude",   unit: "°",    color: "#60a5fa", group: "geo" },
  lon:        { display: "Longitude",  unit: "°",    color: "#60a5fa", group: "geo" },
  alt:        { display: "Altitude",   unit: "m",    color: "#a78bfa", group: "geo" },
  gforce_x:   { display: "G long",     unit: "g",    color: "#34d399", group: "g" },
  gforce_y:   { display: "G lat",      unit: "g",    color: "#fbbf24", group: "g" },
  gforce_z:   { display: "G vert",     unit: "g",    color: "#94a3b8", group: "g" },
  steering:   { display: "Steering",   unit: "°",    color: "#c084fc", group: "other" },
  lap:        { display: "Lap",        unit: "",     color: "#888",    group: "lap" },
  egt:        { display: "Exhaust T",  unit: "°C",   color: "#fb7185", group: "engine" },
  water_temp: { display: "Water T",    unit: "°C",   color: "#67e8f9", group: "engine" },
};

export type ChannelGroup = "speed" | "input" | "g" | "engine" | "geo" | "lap" | "other";

const CHANNEL_KEYS = Object.keys(PATTERNS) as ChannelKey[];

function normalizeColName(s: string): string {
  return s.toLowerCase().replace(/[\s_\-/[\](){}]/g, "");
}

function pickColumn(headerCells: string[], patterns: string[]): number {
  const norm = headerCells.map(normalizeColName);
  for (const pat of patterns) {
    for (let i = 0; i < norm.length; i++) {
      if (norm[i]!.includes(pat)) return i;
    }
  }
  return -1;
}

function detectDelimiter(line: string): string {
  const counts: Record<string, number> = { ",": 0, ";": 0, "\t": 0 };
  for (const ch of line) if (ch in counts) counts[ch]!++;
  let best = ",";
  let max = -1;
  for (const [d, c] of Object.entries(counts)) {
    if (c > max) { max = c; best = d; }
  }
  return best;
}

/** Pull `[unit]` or `(unit)` annotations out of a CSV header column. */
function extractUnit(name: string): string {
  const m = /[\[(]([^\])]+)[\])]\s*$/.exec(name);
  return m ? m[1]!.trim() : "";
}

function findHeaderLine(lines: string[]): number {
  let best = 0;
  let bestScore = -1;
  const limit = Math.min(60, lines.length);
  for (let i = 0; i < limit; i++) {
    const l = lines[i]!;
    if (!l.trim()) continue;
    if (l.startsWith("#")) continue;
    const d = detectDelimiter(l);
    const cells = l.split(d);
    if (cells.length < 2) continue;
    let nonNumeric = 0;
    for (const c of cells) {
      const cleaned = c.replace(/^"|"$/g, "").trim();
      if (!cleaned) continue;
      if (!Number.isFinite(Number(cleaned))) nonNumeric++;
    }
    if (nonNumeric > bestScore) { bestScore = nonNumeric; best = i; }
  }
  return best;
}

export type ParsedChannel = {
  key: ChannelKey;
  display: string;
  unit: string;
  color: string;
  group: ChannelGroup;
  min: number;
  max: number;
  values: Float32Array;
};

export type ParsedTelemetry = {
  rowCount: number;
  /** Sample times normalized so first sample = 0, seconds. */
  t: Float32Array;
  /** Duration (last t). */
  duration: number;
  channels: ParsedChannel[];
};

export function parseTelemetryClient(raw: string): ParsedTelemetry {
  const text = raw.replace(/\r\n?/g, "\n");
  const lines = text.split("\n");
  if (lines.length === 0) {
    return { rowCount: 0, t: new Float32Array(0), duration: 0, channels: [] };
  }
  const hi = findHeaderLine(lines);
  const headerRaw = lines[hi]!;
  const delim = detectDelimiter(headerRaw);
  const header = headerRaw.split(delim).map((s) => s.replace(/^"|"$/g, "").trim());
  const colT = pickColumn(header, TIME_PATTERNS);
  const colMap: Partial<Record<ChannelKey, number>> = {};
  for (const k of CHANNEL_KEYS) {
    const i = pickColumn(header, PATTERNS[k]);
    if (i >= 0) colMap[k] = i;
  }

  const rowStart = hi + 1;
  let n = 0;
  for (let i = rowStart; i < lines.length; i++) {
    const l = lines[i]!;
    if (!l || l.startsWith("#")) continue;
    if (l.indexOf(delim) < 0) continue;
    if (colT >= 0) {
      const cells = l.split(delim);
      const tv = parseFloat(cells[colT] ?? "");
      if (!Number.isFinite(tv)) continue;
    }
    n++;
  }

  const t = new Float32Array(n);
  const series: Partial<Record<ChannelKey, Float32Array>> = {};
  for (const k of CHANNEL_KEYS) {
    if (colMap[k] !== undefined) series[k] = new Float32Array(n);
  }

  let r = 0;
  let t0: number | null = null;
  for (let i = rowStart; i < lines.length; i++) {
    const l = lines[i]!;
    if (!l || l.startsWith("#")) continue;
    if (l.indexOf(delim) < 0) continue;
    const cells = l.split(delim);
    let tv: number;
    if (colT >= 0) {
      tv = parseFloat(cells[colT] ?? "");
      if (!Number.isFinite(tv)) continue;
    } else {
      tv = r * 0.1;
    }
    if (t0 === null) t0 = tv;
    t[r] = tv - t0;

    for (const k of CHANNEL_KEYS) {
      const idx = colMap[k];
      if (idx === undefined) continue;
      const raw2 = cells[idx];
      if (raw2 === undefined || raw2 === "") {
        series[k]![r] = NaN;
        continue;
      }
      const v = parseFloat(raw2);
      series[k]![r] = Number.isFinite(v) ? v : NaN;
    }
    r++;
  }

  // Per-channel header units, e.g. "GPS Speed [m/s]" -> "m/s".
  const headerUnit: Partial<Record<ChannelKey, string>> = {};
  for (const k of CHANNEL_KEYS) {
    const idx = colMap[k];
    if (idx === undefined) continue;
    const u = extractUnit(header[idx] ?? "");
    if (u) headerUnit[k] = u;
  }

  // Normalize 0..1 throttle/brake to 0..100.
  for (const k of ["throttle", "brake"] as const) {
    const arr = series[k];
    if (!arr) continue;
    let max = 0;
    for (let i = 0; i < arr.length; i++) {
      const v = arr[i];
      if (typeof v === "number" && Number.isFinite(v) && v > max) max = v;
    }
    if (max > 0 && max <= 1.5) {
      for (let i = 0; i < arr.length; i++) {
        const v = arr[i];
        if (typeof v === "number") arr[i] = v * 100;
      }
    }
  }

  // Convert m/s -> km/h for speed (AIM's xrk_convert emits GPS Speed in m/s).
  // Kart racers + the chart legend default to km/h; rewriting the samples here
  // keeps the chart axis honest end-to-end.
  if (series.speed && (headerUnit.speed === "m/s" || headerUnit.speed === "mps")) {
    const arr = series.speed;
    for (let i = 0; i < arr.length; i++) {
      const v = arr[i];
      if (typeof v === "number") arr[i] = v * 3.6;
    }
    headerUnit.speed = "km/h";
  }

  // Build channels list with min/max
  const channels: ParsedChannel[] = [];
  for (const k of CHANNEL_KEYS) {
    const arr = series[k];
    if (!arr) continue;
    let min = +Infinity, max = -Infinity;
    for (let i = 0; i < arr.length; i++) {
      const v = arr[i];
      if (typeof v !== "number" || !Number.isFinite(v)) continue;
      if (v < min) min = v;
      if (v > max) max = v;
    }
    if (!Number.isFinite(min)) min = 0;
    if (!Number.isFinite(max)) max = 0;
    const meta = CHANNEL_META[k];
    channels.push({
      key: k,
      display: meta.display,
      // Prefer the unit annotation from the CSV header — it's the source of
      // truth for that file's data. Falls back to the canonical metadata.
      unit: headerUnit[k] || meta.unit,
      color: meta.color,
      group: meta.group,
      min,
      max,
      values: arr,
    });
  }

  const duration = n > 0 ? t[n - 1]! : 0;
  return { rowCount: n, t, duration, channels };
}

/** Binary search for the data index closest to a given normalized data time. */
export function sampleIndexAt(t: Float32Array, target: number): number {
  if (t.length === 0) return -1;
  if (target <= t[0]!) return 0;
  if (target >= t[t.length - 1]!) return t.length - 1;
  let lo = 0;
  let hi = t.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (t[mid]! <= target) lo = mid;
    else hi = mid;
  }
  // Pick the closer neighbour
  return target - t[lo]! <= t[hi]! - target ? lo : hi;
}
