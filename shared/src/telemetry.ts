/** One CSV interpretation for ingestion, lap detection, charts and GPS distance. */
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

const TIME_PATTERNS = ["time", "session time", "elapsed", "elapsed time", "time seconds", "timestamp", "time s", "time ms", "time us", "cts"];

const PATTERNS: Record<ChannelKey, string[]> = {
  speed:       ["gpsspeed", "vehiclespeed", "speed_kmh", "speed_mph", "speed"],
  throttle:    ["throttlepos", "throttle_pos", "tps", "throttle", "accelerator", "gas"],
  brake:       ["brakepress", "brake_press", "brakepos", "brake_pos", "brake"],
  rpm:         ["engine_rpm", "enginerpm", "rpm"],
  lat:         ["gps latitude", "gps lat", "latitude", "lat"],
  lon:         ["gps longitude", "gps lon", "longitude", "lon", "lng"],
  alt:         ["gps_altitude", "altitude", "_alt", "elev"],
  gforce_x:    ["gps_lonacc", "lonacc", "lon_acc", "accelerometerx", "accelerx", "accel_x", "g_long"],
  gforce_y:    ["gps_latacc", "latacc", "lat_acc", "accelerometery", "accelery", "accel_y", "g_lat"],
  gforce_z:    ["gps_vertacc", "vertaccel", "accelerometerz", "accelerz", "accel_z", "g_vert"],
  steering:    ["steering_angle", "steeringangle", "steering"],
  lap:         ["gps_lapbeacon", "lapbeacon", "gps_lap", "lap_beacon", "lap_number", "lap counter", "lap"],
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
export type ParsedChannel = { key: ChannelKey; display: string; unit: string; rawHeader: string; color: string; group: ChannelGroup; min: number; max: number; values: Float64Array };
export type ChannelSummary = Omit<ParsedChannel, "values">;
export type ParsedTelemetry = { format: "aim_csv" | "racebox_csv" | "gopro_te" | "generic_csv"; delimiter: string; headerLine: number; rowCount: number; duration: number; channels: ParsedChannel[]; series: Partial<Record<ChannelKey, Float64Array>>; t: Float64Array };
const normalize = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, "");
function column(header: string): { name: string; unit: string } {
  const match = /^(.*?)\s*[\[(]([^\])]+)[\])]\s*$/.exec(header);
  return match ? { name: match[1]!.trim(), unit: match[2]!.trim() } : { name: header.trim(), unit: "" };
}
function pick(headers: string[], aliases: string[]): number {
  const names = headers.map((h) => normalize(column(h).name));
  for (const alias of aliases) {
    const index = names.indexOf(normalize(alias));
    if (index >= 0) return index;
  }
  return -1;
}
/** RFC-style CSV records, including quoted delimiters/newlines and escaped quotes. */
function* records(raw: string, delimiter: string): Generator<string[]> {
  let cells: string[] = [], value = "", quoted = false;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]!;
    if (ch === '"') {
      if (quoted && raw[i + 1] === '"') { value += '"'; i++; }
      else if (quoted) quoted = false;
      else if (!value.trim()) { quoted = true; value = ""; }
      else value += ch;
    } else if (!quoted && ch === delimiter) { cells.push(value.trim()); value = ""; }
    else if (!quoted && (ch === "\n" || ch === "\r")) {
      cells.push(value.trim()); yield cells; cells = []; value = "";
      if (ch === "\r" && raw[i + 1] === "\n") i++;
    } else value += ch;
  }
  if (quoted) throw new Error("Unclosed quoted CSV field");
  if (value || cells.length) { cells.push(value.trim()); yield cells; }
}
function headerOf(raw: string) {
  let best: { cells: string[]; index: number; delimiter: string; score: number } | null = null;
  for (const delimiter of [",", ";", "\t"]) {
    let index = 0;
    try { for (const cells of records(raw, delimiter)) {
      if (pick(cells, TIME_PATTERNS) >= 0 && !cells[0]?.startsWith("#")) {
        const score = CHANNEL_KEYS.filter((k) => pick(cells, PATTERNS[k]) >= 0).length;
        if (score && (!best || score > best.score)) best = { cells, index, delimiter, score };
      }
      if (++index >= 60) break;
    } } catch { /* A wrong delimiter can change quote boundaries. Validate the chosen format below. */ }
  }
  if (!best) throw new Error("CSV needs a time column and a recognized telemetry channel");
  return best;
}
const numeric = (value: string | undefined): number => value?.trim() ? Number(value) : NaN;
function timeScale(header: string): number {
  const unit = column(header).unit.toLowerCase();
  if (["ms", "millisecond", "milliseconds"].includes(unit) || /(?:_|\s)ms$/i.test(header)) return 0.001;
  if (["us", "µs", "microseconds"].includes(unit) || /(?:_|\s)us$/i.test(header)) return 0.000001;
  if (["min", "minutes"].includes(unit)) return 60;
  if (unit && !["s", "sec", "second", "seconds"].includes(unit)) throw new Error(`Unsupported time unit: ${unit}`);
  return 1;
}
export function parseTelemetryCsv(input: string): ParsedTelemetry {
  const raw = input.replace(/^\uFEFF/, "");
  const header = headerOf(raw);
  const timeColumn = pick(header.cells, TIME_PATTERNS);
  let scale = timeScale(header.cells[timeColumn]!);
  const units = header.cells.map((name) => column(name).unit);
  const selected = CHANNEL_KEYS.flatMap((key) => {
    const index = pick(header.cells, PATTERNS[key]);
    return index >= 0 && index !== timeColumn ? [{ key, index, values: [] as number[] }] : [];
  });
  const times: number[] = [];
  let line = 0, start: number | null = null, previous = -Infinity;
  for (const cells of records(raw, header.delimiter)) {
    if (line++ <= header.index || cells[0]?.startsWith("#") || cells.every((cell) => !cell)) continue;
    // AIM and other loggers put units on a separate row. Those units are as
    // authoritative as inline [units]; silently skipping them changes physics.
    const timeUnit = cells[timeColumn]?.toLowerCase();
    if (!times.length && timeUnit && /^(?:s|sec|second|seconds|ms|millisecond|milliseconds|us|µs|microseconds|min|minutes)$/.test(timeUnit)) {
      if (cells.length !== header.cells.length) throw new Error("CSV unit row must match the header");
      if (units[timeColumn] && timeScale(`[${units[timeColumn]}]`) !== timeScale(`[${timeUnit}]`)) throw new Error("Conflicting time units in CSV header and unit row");
      scale = timeScale(`[${timeUnit}]`);
      for (let i = 0; i < units.length; i++) {
        if (units[i] && cells[i] && units[i]!.toLowerCase() !== cells[i]!.toLowerCase() && i !== timeColumn) throw new Error(`Conflicting units for ${header.cells[i]}`);
        units[i] ||= cells[i]!;
      }
      continue;
    }
    const time = numeric(cells[timeColumn]) * scale;
    if (!Number.isFinite(time)) continue; // Metadata/unit rows have no sample time.
    if (cells.length !== header.cells.length) throw new Error(`CSV row ${line} has ${cells.length} fields; expected ${header.cells.length}`);
    if (time <= previous) throw new Error(`Time must increase at CSV row ${line}; remove duplicate or reversed timestamps`);
    if (start === null) start = time;
    previous = time;
    times.push(time - start);
    for (const channel of selected) channel.values.push(numeric(cells[channel.index]));
  }
  const channels: ParsedChannel[] = [], series: ParsedTelemetry["series"] = {};
  for (const channel of selected) {
    const { key, index } = channel;
    const rawHeader = header.cells[index]!;
    const explicitUnit = units[index]!;
    let unit = explicitUnit || CHANNEL_META[key].unit;
    let factor = 1;
    if (key === "speed") {
      if (["m/s", "mps"].includes(unit.toLowerCase())) factor = 3.6;
      if (unit.toLowerCase() === "mph" || normalize(rawHeader) === "speedmph") factor = 1.609344;
      if (factor !== 1) unit = "km/h";
    }
    // Only infer a fraction when the source has no explicit physical unit.
    if ((key === "throttle" || key === "brake") && !explicitUnit) {
      let peak = 0;
      for (const value of channel.values) if (Number.isFinite(value)) peak = Math.max(peak, value);
      if (peak > 0 && peak <= 1) factor = 100;
    }
    const values = Float64Array.from(channel.values, (value) => {
      if (!Number.isFinite(value) || (key === "lat" && Math.abs(value) > 90) || (key === "lon" && Math.abs(value) > 180)) return NaN;
      return value * factor;
    });
    let min = Infinity, max = -Infinity;
    for (const value of values) if (Number.isFinite(value)) { min = Math.min(min, value); max = Math.max(max, value); }
    if (!Number.isFinite(min)) continue;
    series[key] = values;
    channels.push({ key, ...CHANNEL_META[key], unit, rawHeader, min, max, values });
  }
  if (!times.length || !channels.length) throw new Error("No numeric telemetry samples found");
  const names = header.cells.join(" ").toLowerCase();
  const format = /gps[ _]speed|gps[ _]lapbeacon|gps[ _]latacc/.test(names) ? "aim_csv" : /racebox|hdop|fix mode/.test(names) ? "racebox_csv" : /gopro|gpx/.test(names) ? "gopro_te" : "generic_csv";
  return { format, delimiter: header.delimiter, headerLine: header.index, rowCount: times.length, duration: times.at(-1)!, channels, series, t: Float64Array.from(times) };
}
export function summariseChannels(channels: ParsedChannel[]): ChannelSummary[] {
  return channels.map(({ values: _values, ...summary }) => summary);
}
export function sampleIndexAt(t: ArrayLike<number>, target: number): number {
  if (!t.length) return -1;
  if (target <= t[0]!) return 0;
  if (target >= t[t.length - 1]!) return t.length - 1;
  let lo = 0, hi = t.length - 1;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (t[mid]! <= target) lo = mid; else hi = mid; }
  return target - t[lo]! <= t[hi]! - target ? lo : hi;
}
