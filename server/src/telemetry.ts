/**
 * Telemetry CSV parser.
 *
 * Eats:
 *   - AIM RaceStudio CSV exports (the kind produced by xrk_to_csv.py)
 *   - RaceBox cloud CSV exports
 *   - Generic CSVs with a Time column + named channels
 *   - GoPro Telemetry Extractor exports (loose channel naming)
 *
 * Doesn't eat: AiM .xrk binary (needs proprietary Windows DLL — out of scope).
 *
 * Channel name matching is a fuzzy substring-in-lowered-name search, with a
 * priority list per canonical channel. Inspired by OpenLap's aim_data.py
 * (~/Desktop/OpenLap/aim_data.py), expanded to cover throttle/brake which
 * OpenLap doesn't surface.
 */

/* ----------------------------------------------------------------------------
 * Channel patterns — checked in order; first match wins.
 *
 * Each list of patterns is run against a column's "normalized name" which is
 * the column lowercased and space-stripped. So "GPS Speed" -> "gpsspeed",
 * "Throttle Pos" -> "throttlepos", "Brake Press" -> "brakepress". A substring
 * hit on any pattern is enough.
 * --------------------------------------------------------------------------- */
type ChannelKey =
  | "time"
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

const PATTERNS: Record<ChannelKey, string[]> = {
  time:        ["time(s)", "session_time", "elapsed", "time_seconds", "timestamp", "time"],
  speed:       ["gpsspeed", "vehiclespeed", "speed_kmh", "speed_mph", "speed"],
  throttle:    ["throttlepos", "throttle_pos", "tps", "throttle", "accelerator", "gas"],
  brake:       ["brakepress", "brake_press", "brakepos", "brake_pos", "brake"],
  rpm:         ["engine_rpm", "enginerpm", "rpm"],
  lat:         ["gps_latitude", "gps_lat", "latitude", "_lat"],
  lon:         ["gps_longitude", "gps_lon", "longitude", "_lon", "_lng"],
  alt:         ["gps_altitude", "altitude", "_alt", "elev"],
  // OpenLap prefers GPS-derived accel over raw IMU. Mirror that.
  gforce_x:    ["gps_lonacc", "lonacc", "lon_acc", "accelerometerx", "accelerx", "accel_x", "g_long"],
  gforce_y:    ["gps_latacc", "latacc", "lat_acc", "accelerometery", "accelery", "accel_y", "g_lat"],
  gforce_z:    ["gps_vertacc", "vertaccel", "accelerometerz", "accelerz", "accel_z", "g_vert"],
  steering:    ["steering_angle", "steeringangle", "steering"],
  lap:         ["gps_lapbeacon", "lapbeacon", "gps_lap", "lap_beacon", "lap_number", "lap"],
  egt:         ["exhaust_temp", "egt", "exh_temp"],
  water_temp:  ["water_temp", "h2o_temp", "coolant_temp"],
};

const DISPLAY: Record<ChannelKey, { display: string; unitDefault: string; color: string; group: "speed" | "input" | "g" | "engine" | "geo" | "lap" | "other" }> = {
  time:       { display: "Time",       unitDefault: "s",     color: "#888",     group: "other" },
  speed:      { display: "Speed",      unitDefault: "km/h",  color: "#fafafa",  group: "speed" },
  throttle:   { display: "Throttle",   unitDefault: "%",     color: "#22c55e",  group: "input" },
  brake:      { display: "Brake",      unitDefault: "%",     color: "#ef4444",  group: "input" },
  rpm:        { display: "RPM",        unitDefault: "rpm",   color: "#f59e0b",  group: "engine" },
  lat:        { display: "Latitude",   unitDefault: "°",     color: "#60a5fa",  group: "geo" },
  lon:        { display: "Longitude",  unitDefault: "°",     color: "#60a5fa",  group: "geo" },
  alt:        { display: "Altitude",   unitDefault: "m",     color: "#a78bfa",  group: "geo" },
  gforce_x:   { display: "G long",     unitDefault: "g",     color: "#34d399",  group: "g" },
  gforce_y:   { display: "G lat",      unitDefault: "g",     color: "#fbbf24",  group: "g" },
  gforce_z:   { display: "G vert",     unitDefault: "g",     color: "#94a3b8",  group: "g" },
  steering:   { display: "Steering",   unitDefault: "°",     color: "#c084fc",  group: "other" },
  lap:        { display: "Lap",        unitDefault: "",      color: "#888",     group: "lap" },
  egt:        { display: "Exhaust T",  unitDefault: "°C",    color: "#fb7185",  group: "engine" },
  water_temp: { display: "Water T",    unitDefault: "°C",    color: "#67e8f9",  group: "engine" },
};

const CHANNEL_KEYS: ChannelKey[] = Object.keys(PATTERNS) as ChannelKey[];

function normalizeColName(s: string): string {
  return s.toLowerCase().replace(/[\s_\-/[\](){}]/g, "");
}

function pickColumn(headerCells: string[], key: ChannelKey): number {
  const norm = headerCells.map(normalizeColName);
  for (const pat of PATTERNS[key]) {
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

/**
 * Find the header row inside a CSV. AIM exports prepend metadata lines like
 * `# Session-Date: ...`; the GoPro telemetry exporter writes a quoted JSON
 * block of camera info before the real header. We scan the first ~60 lines
 * for the row with the most non-numeric, comma-separated tokens.
 */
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
    // Count non-numeric cells — a header row has many; data rows have few.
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

function detectFormat(headerCells: string[]): "aim_csv" | "racebox_csv" | "gopro_te" | "generic_csv" {
  const lower = headerCells.map((c) => c.toLowerCase()).join("|");
  if (lower.includes("gps_lapbeacon") || lower.includes("gps_speed") || lower.includes("gps_latacc")) return "aim_csv";
  if (lower.includes("racebox") || lower.includes("hdop") || lower.includes("fix mode")) return "racebox_csv";
  if (lower.includes("gpx") || lower.includes("gopro")) return "gopro_te";
  return "generic_csv";
}

export type ParsedChannel = {
  key: ChannelKey;
  display: string;
  unit: string;
  rawHeader: string;
  color: string;
  group: "speed" | "input" | "g" | "engine" | "geo" | "lap" | "other";
  min: number;
  max: number;
};

export type ParsedTelemetry = {
  format: "aim_csv" | "racebox_csv" | "gopro_te" | "generic_csv";
  delimiter: string;
  headerLine: number;
  rowCount: number;
  duration: number;                       // last-time minus first-time, seconds
  channels: ParsedChannel[];
  /** Canonical channel -> sample array. Times normalized so first sample is 0. */
  series: Partial<Record<ChannelKey, Float32Array>>;
  /** Sample times, monotonic, starting at 0. */
  t: Float32Array;
};

export function parseTelemetryCsv(raw: string): ParsedTelemetry {
  const text = raw.replace(/\r\n?/g, "\n");
  const lines = text.split("\n");
  if (lines.length === 0) {
    return { format: "generic_csv", delimiter: ",", headerLine: 0, rowCount: 0, duration: 0, channels: [], series: {}, t: new Float32Array(0) };
  }
  const headerLine = findHeaderLine(lines);
  const headerRaw = lines[headerLine]!;
  const delimiter = detectDelimiter(headerRaw);
  const header = headerRaw.split(delimiter).map((s) => s.replace(/^"|"$/g, "").trim());

  // Extract unit annotations of the form "Foo [unit]" or "Foo (unit)".
  function extractUnit(name: string): { name: string; unit: string } {
    const m = /^(.*?)\s*[\[(]([^\])]+)[\])]\s*$/.exec(name);
    if (m) return { name: m[1]!.trim(), unit: m[2]!.trim() };
    return { name, unit: "" };
  }

  // Resolve each canonical channel to a column index.
  const colIdx: Partial<Record<ChannelKey, number>> = {};
  for (const k of CHANNEL_KEYS) {
    const i = pickColumn(header, k);
    if (i >= 0) colIdx[k] = i;
  }
  // Time is required. If no explicit time, we'll synthesize one at 10 Hz later.
  const hasExplicitTime = colIdx.time !== undefined;

  // Allocate per-channel sample arrays. We do a two-pass parse so we know the
  // exact row count up front — fewer reallocs, no per-row push.
  const rowStart = headerLine + 1;
  // Count valid rows
  let n = 0;
  for (let i = rowStart; i < lines.length; i++) {
    const l = lines[i]!;
    if (!l || l.startsWith("#")) continue;
    if (l.indexOf(delimiter) < 0) continue;
    // Quick numeric check on the time column if present
    if (hasExplicitTime) {
      const cells = l.split(delimiter);
      const tv = parseFloat(cells[colIdx.time!] ?? "");
      if (!Number.isFinite(tv)) continue;
    }
    n++;
  }

  const t = new Float32Array(n);
  const series: Partial<Record<ChannelKey, Float32Array>> = {};
  for (const k of CHANNEL_KEYS) {
    if (k === "time") continue;
    if (colIdx[k] !== undefined) series[k] = new Float32Array(n);
  }

  let r = 0;
  let t0: number | null = null;
  let prevT = 0;
  for (let i = rowStart; i < lines.length; i++) {
    const l = lines[i]!;
    if (!l || l.startsWith("#")) continue;
    if (l.indexOf(delimiter) < 0) continue;
    const cells = l.split(delimiter);
    let tv: number;
    if (hasExplicitTime) {
      tv = parseFloat(cells[colIdx.time!] ?? "");
      if (!Number.isFinite(tv)) continue;
    } else {
      tv = r * 0.1; // 10 Hz fallback
    }
    if (t0 === null) t0 = tv;
    // Some loggers use Unix timestamps — normalize by subtracting t0.
    let normT = tv - t0;
    if (normT < 0) normT = prevT; // monotonic guard
    t[r] = normT;
    prevT = normT;

    for (const k of CHANNEL_KEYS) {
      if (k === "time") continue;
      const idx = colIdx[k];
      if (idx === undefined) continue;
      const raw = cells[idx];
      if (raw === undefined || raw === "") {
        series[k]![r] = NaN;
        continue;
      }
      const v = parseFloat(raw);
      series[k]![r] = Number.isFinite(v) ? v : NaN;
    }
    r++;
  }

  // Normalize throttle/brake from 0..1 to 0..100 if it looks like fractions.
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

  const format = detectFormat(header);

  // Build per-channel min/max + Channel descriptors
  const channels: ParsedChannel[] = [];
  for (const k of CHANNEL_KEYS) {
    if (k === "time") continue;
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
    const idx = colIdx[k]!;
    const rawHeader = header[idx] ?? "";
    const { unit } = extractUnit(rawHeader);
    channels.push({
      key: k,
      display: DISPLAY[k].display,
      unit: unit || DISPLAY[k].unitDefault,
      rawHeader,
      color: DISPLAY[k].color,
      group: DISPLAY[k].group,
      min,
      max,
    });
  }

  const duration = n > 0 ? t[n - 1]! - t[0]! : 0;
  return { format, delimiter, headerLine, rowCount: n, duration, channels, series, t };
}

/** Compact channel list for storing in DB (no Float32Arrays). */
export function summariseChannels(channels: ParsedChannel[]) {
  return channels.map((c) => ({
    key: c.key,
    display: c.display,
    unit: c.unit,
    rawHeader: c.rawHeader,
    color: c.color,
    group: c.group,
    min: Math.round(c.min * 1000) / 1000,
    max: Math.round(c.max * 1000) / 1000,
  }));
}
