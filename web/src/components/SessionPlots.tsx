import { deltaAtProgress, interpolateSeries, type LapSeries } from "@stint/shared";

type Points = { x: number; y: number }[];
const selectedColor = "#4ade80";
const referenceColor = "#60a5fa";
function plotY(value: number, minimum: number, maximum: number) {
  return maximum === minimum ? 72.5 : 130 - (value - minimum) / (maximum - minimum) * 115;
}
function path(points: Points, minimum: number, maximum: number) {
  let drawing = false;
  return points.map((p) => {
    if (!Number.isFinite(p.y)) { drawing = false; return ""; }
    const command = drawing ? "L" : "M"; drawing = true;
    return `${command}${(p.x * 8.8 + 10).toFixed(2)},${plotY(p.y, minimum, maximum).toFixed(2)}`;
  }).join(" ");
}
function channelPoints(series: LapSeries, key: "speed" | "rpm"): Points {
  const values = series.channels[key]; if (!values) return [];
  // Per-pixel extrema preserve short RPM peaks without a huge SVG path.
  const points: Points = [];
  for (let start = 0; start < values.length;) {
    if (!Number.isFinite(values[start])) { points.push({ x: series.progress[start]!, y: NaN }); start++; continue; }
    const bucket = Math.floor(series.progress[start]! * 8.8); let end = start + 1, low = start, high = start;
    while (end < values.length && Number.isFinite(values[end]) && Math.floor(series.progress[end]! * 8.8) === bucket) { if (values[end]! < values[low]!) low = end; if (values[end]! > values[high]!) high = end; end++; }
    for (const index of [...new Set([start, low, high, end - 1])].sort((a, b) => a - b)) points.push({ x: series.progress[index]!, y: values[index]! });
    start = end;
  }
  return points;
}
function Plot({ title, main, reference = [], zeroLine = false, progress, seek }: { title: string; main: Points; reference?: Points; zeroLine?: boolean; progress: number; seek: (progress: number) => void }) {
  let minimum = zeroLine ? 0 : Infinity, maximum = zeroLine ? 0 : -Infinity;
  for (const { y } of [...main, ...reference]) {
    if (!Number.isFinite(y)) continue;
    minimum = Math.min(minimum, y);
    maximum = Math.max(maximum, y);
  }
  if (!Number.isFinite(minimum)) return <p className="border-t border-border py-3 text-sm text-muted-foreground">{title} data is unavailable.</p>;
  const zero = plotY(0, minimum, maximum);
  return <figure className="border-b border-border py-2">
    <figcaption className="flex justify-between"><span>{title}</span><span className="text-xs text-muted-foreground tabular-nums">{minimum.toFixed(1)} – {maximum.toFixed(1)}</span></figcaption>
    <svg role="img" aria-label={title} viewBox="0 0 900 145" className="w-full cursor-crosshair" onClick={(e) => { const rect = e.currentTarget.getBoundingClientRect(); seek(Math.max(0, Math.min(100, ((e.clientX - rect.left) / rect.width * 900 - 10) / 8.8))); }}>
      <path d="M10 130H890" stroke="currentColor" opacity=".2" />
      {zeroLine && <path d={`M10 ${zero}H890`} stroke="currentColor" opacity=".4" strokeDasharray="4 4" />}
      <path d={path(reference, minimum, maximum)} fill="none" stroke={referenceColor} strokeWidth="1.5" />
      <path d={path(main, minimum, maximum)} fill="none" stroke={zeroLine ? "currentColor" : selectedColor} strokeWidth="1.5" />
      <path d={`M${progress * 8.8 + 10} 5V135`} stroke="currentColor" opacity=".65" />
    </svg>
  </figure>;
}
export function SessionPlots({ main, reference, progress, seek }: { main: LapSeries; reference: LapSeries | null; progress: number; seek: (progress: number) => void }) {
  const delta = reference ? deltaAtProgress(main, reference, progress) : null;
  const speed = main.channels.speed ? interpolateSeries(main.progress, main.channels.speed, progress) : null;
  const rpm = main.channels.rpm ? interpolateSeries(main.progress, main.channels.rpm, progress) : null;
  return <section className="coach-card" aria-label="Lap comparison">
    <h3 className="mb-3 text-lg font-medium">Lap comparison</h3>
    <div className="flex flex-wrap justify-between gap-3 tabular-nums">
      <span>Speed {speed?.toFixed(1) ?? "—"} km/h</span><span>RPM {rpm?.toFixed(0) ?? "—"}</span><span aria-label="Time delta">Δ {delta === null ? "—" : `${delta >= 0 ? "+" : ""}${delta.toFixed(3)} s`}</span>
    </div>
    <div className="my-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
      <span className="flex items-center gap-2"><span aria-hidden="true" className="h-0.5 w-4" style={{ backgroundColor: selectedColor }} />Selected lap</span>
      {reference && <span className="flex items-center gap-2"><span aria-hidden="true" className="h-0.5 w-4" style={{ backgroundColor: referenceColor }} />Reference lap</span>}
      {reference && <span>Positive delta means the selected lap is slower.</span>}
    </div>
    <label className="mb-3">Lap position · {progress.toFixed(1)}%<input aria-label="Lap position" type="range" min="0" max="100" step="0.1" value={progress} onChange={(e) => seek(Number(e.target.value))} /></label>
    <Plot title="Speed · km/h" main={channelPoints(main, "speed")} reference={reference ? channelPoints(reference, "speed") : []} progress={progress} seek={seek} />
    <Plot title="RPM" main={channelPoints(main, "rpm")} reference={reference ? channelPoints(reference, "rpm") : []} progress={progress} seek={seek} />
    {reference && <Plot title="Time delta · seconds" main={Array.from({ length: 501 }, (_, i) => ({ x: i / 5, y: deltaAtProgress(main, reference, i / 5) ?? NaN }))} zeroLine progress={progress} seek={seek} />}
    <p className="mt-3 text-xs text-muted-foreground text-pretty">Lap position is estimated from speed and scaled to each lap’s length.</p>
    <details className="mt-3"><summary className="cursor-pointer">GPS paths</summary><GpsPaths main={main} reference={reference} /></details>
  </section>;
}
function GpsPaths({ main, reference }: { main: LapSeries; reference: LapSeries | null }) {
  const points = (series: LapSeries | null): Points => {
    if (!series?.channels.lat || !series.channels.lon) return [];
    return Array.from(series.channels.lat, (lat, i) => ({ x: series.channels.lon?.[i] ?? NaN, y: lat })).filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y) && (p.x !== 0 || p.y !== 0));
  };
  const a = points(main), b = points(reference), all = [...a, ...b];
  if (!all.length) return <p className="text-muted-foreground">No GPS coordinates in these laps.</p>;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const point of all) { minX = Math.min(minX, point.x); minY = Math.min(minY, point.y); maxX = Math.max(maxX, point.x); maxY = Math.max(maxY, point.y); }
  const scaleX = Math.cos(all[0]!.y * Math.PI / 180);
  const width = (maxX - minX) * scaleX, height = maxY - minY;
  const scale = 280 / Math.max(width, height, 1e-9);
  const line = (items: Points) => items.map((p, i) => `${i ? "L" : "M"}${20 + (p.x - minX) * scaleX * scale},${300 - (p.y - minY) * scale}`).join(" ");
  return <svg viewBox="0 0 320 320" role="img" aria-label="GPS lap paths" className="max-h-80 w-full"><path d={line(b)} fill="none" stroke="#60a5fa" strokeWidth="2" /><path d={line(a)} fill="none" stroke="#4ade80" strokeWidth="2" /></svg>;
}
