import { useEffect, useMemo, useRef, useState } from "react";
import { sampleIndexAt, type ParsedTelemetry } from "@stint/shared/telemetry";
import type { VideoLap } from "../lib/laps";
import { lapIndexAt } from "../lib/laps";

/**
 * GPS track map, coloured by speed — LapInsight's top-left pane.
 *
 * The projection is a local equirectangular one: metres-per-degree of longitude
 * shrinks by cos(latitude), so we scale x by that and get a map that's correct
 * in shape at circuit scale without pulling in a projection library. Good to
 * well under a metre over a few kilometres, which is far past what a kart track
 * needs.
 *
 * Rendering:
 *   - The full session trace goes down in dim grey, so you always see the whole
 *     circuit even when a single lap is isolated.
 *   - The active (or reference) lap is drawn on top as short segments coloured
 *     by speed, viridis-style, low = purple through to high = yellow.
 *   - The car is a dot at the current sample.
 */

type Props = {
  parsed: ParsedTelemetry | null;
  /** Video time -> data time offset. data_t = video_t - offset. */
  offset: number;
  currentTime: number;
  laps: VideoLap[];
  /** When set, that lap is highlighted instead of the one you're inside. */
  isolateLapId: string | null;
  onSeek: (videoT: number) => void;
};

/** Sampled viridis. Perceptually uniform, reads well on the dark surface. */
const VIRIDIS: [number, number, number][] = [
  [68, 1, 84], [72, 40, 120], [62, 74, 137], [49, 104, 142],
  [38, 130, 142], [31, 158, 137], [53, 183, 121], [110, 206, 88],
  [181, 222, 43], [253, 231, 37],
];

function viridis(f: number): string {
  const x = Math.max(0, Math.min(1, f)) * (VIRIDIS.length - 1);
  const i = Math.floor(x);
  const j = Math.min(VIRIDIS.length - 1, i + 1);
  const t = x - i;
  const a = VIRIDIS[i]!;
  const b = VIRIDIS[j]!;
  return `rgb(${Math.round(a[0] + (b[0] - a[0]) * t)},${Math.round(a[1] + (b[1] - a[1]) * t)},${Math.round(a[2] + (b[2] - a[2]) * t)})`;
}

export function TrackMap({ parsed, offset, currentTime, laps, isolateLapId, onSeek }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });

  const lat = parsed?.channels.find((c) => c.key === "lat")?.values ?? null;
  const lon = parsed?.channels.find((c) => c.key === "lon")?.values ?? null;
  const speedCh = parsed?.channels.find((c) => c.key === "speed") ?? null;

  const dataT = currentTime - offset;

  // Which slice of samples to highlight: an isolated lap, else the lap the
  // playhead is in, else the whole trace.
  const highlight = useMemo(() => {
    if (!parsed || parsed.t.length === 0) return null;
    const target =
      (isolateLapId && laps.find((l) => l.id === isolateLapId)) ||
      (() => {
        const i = lapIndexAt(laps, currentTime);
        return i < 0 ? null : laps[i]!;
      })();
    if (!target) return null;
    const startData = target.startT - offset;
    const endData = (target.endT ?? currentTime + 1) - offset;
    const a = sampleIndexAt(parsed.t, startData);
    const b = sampleIndexAt(parsed.t, endData);
    if (a < 0 || b <= a) return null;
    return { a, b, lap: target };
  }, [parsed, laps, isolateLapId, currentTime, offset]);

  // Geographic bounds of the whole session, plus the projection scale.
  const geo = useMemo(() => {
    if (!lat || !lon) return null;
    let minLat = Infinity, maxLat = -Infinity, minLon = Infinity, maxLon = -Infinity;
    const n = Math.min(lat.length, lon.length);
    for (let i = 0; i < n; i++) {
      const la = lat[i]!;
      const lo = lon[i]!;
      // (0,0) is the classic "no GPS fix" sentinel — never a real circuit.
      if (!Number.isFinite(la) || !Number.isFinite(lo) || (la === 0 && lo === 0)) continue;
      if (la < minLat) minLat = la;
      if (la > maxLat) maxLat = la;
      if (lo < minLon) minLon = lo;
      if (lo > maxLon) maxLon = lo;
    }
    if (!Number.isFinite(minLat) || maxLat === minLat) return null;
    const midLat = (minLat + maxLat) / 2;
    return { minLat, maxLat, minLon, maxLon, lonScale: Math.cos((midLat * Math.PI) / 180) };
  }, [lat, lon]);

  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const ro = new ResizeObserver(() => {
      setSize({ w: wrap.clientWidth, h: wrap.clientHeight });
    });
    ro.observe(wrap);
    setSize({ w: wrap.clientWidth, h: wrap.clientHeight });
    return () => ro.disconnect();
  }, []);

  // Project a sample to canvas px. Aspect-correct, letterboxed, 10px inset.
  const project = useMemo(() => {
    if (!geo || size.w === 0 || size.h === 0) return null;
    const pad = 12;
    const spanLat = geo.maxLat - geo.minLat;
    const spanLon = (geo.maxLon - geo.minLon) * geo.lonScale;
    if (spanLat <= 0 || spanLon <= 0) return null;
    const scale = Math.min((size.w - pad * 2) / spanLon, (size.h - pad * 2) / spanLat);
    const offX = (size.w - spanLon * scale) / 2;
    const offY = (size.h - spanLat * scale) / 2;
    return (la: number, lo: number): [number, number] => [
      offX + (lo - geo.minLon) * geo.lonScale * scale,
      // Latitude increases northward; canvas y increases downward.
      size.h - offY - (la - geo.minLat) * scale,
    ];
  }, [geo, size]);

  // Paint the trace. Only re-runs when the data, size, or highlighted lap
  // changes — the moving dot is a DOM element on top, not a repaint.
  useEffect(() => {
    const c = canvasRef.current;
    if (!c || !project || !lat || !lon || size.w === 0) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = size.w * dpr;
    c.height = size.h * dpr;
    c.style.width = `${size.w}px`;
    c.style.height = `${size.h}px`;
    const ctx = c.getContext("2d");
    if (!ctx) return;
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, size.w, size.h);

    const n = Math.min(lat.length, lon.length);
    const valid = (i: number) => {
      const la = lat[i]!;
      const lo = lon[i]!;
      return Number.isFinite(la) && Number.isFinite(lo) && !(la === 0 && lo === 0);
    };

    // Whole-session trace underneath, so the circuit shape is always visible.
    ctx.strokeStyle = "rgba(250,250,250,0.13)";
    ctx.lineWidth = 3.5;
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.beginPath();
    let started = false;
    // At 80 Hz a whole session is ~55k points; stride so we draw ~4k.
    const stride = Math.max(1, Math.floor(n / 4000));
    for (let i = 0; i < n; i += stride) {
      if (!valid(i)) { started = false; continue; }
      const [x, y] = project(lat[i]!, lon[i]!);
      if (!started) { ctx.moveTo(x, y); started = true; }
      else ctx.lineTo(x, y);
    }
    ctx.stroke();

    // Highlighted lap on top, coloured by speed.
    if (highlight && speedCh) {
      const { a, b } = highlight;
      const sv = speedCh.values;
      // Scale colour to the highlighted lap's own range, not the session's —
      // otherwise an out lap in the pits flattens every other lap's contrast.
      let lo = Infinity, hi = -Infinity;
      for (let i = a; i <= b && i < n; i++) {
        const v = sv[i];
        if (typeof v !== "number" || !Number.isFinite(v)) continue;
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
      const range = hi - lo;
      ctx.lineWidth = 3;
      const segStride = Math.max(1, Math.floor((b - a) / 1200));
      for (let i = a; i < b - segStride && i < n - segStride; i += segStride) {
        if (!valid(i) || !valid(i + segStride)) continue;
        const v = sv[i];
        const f = range > 0 && typeof v === "number" && Number.isFinite(v) ? (v - lo) / range : 0.5;
        const [x1, y1] = project(lat[i]!, lon[i]!);
        const [x2, y2] = project(lat[i + segStride]!, lon[i + segStride]!);
        ctx.strokeStyle = viridis(f);
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();
      }
    }
  }, [project, lat, lon, size, highlight, speedCh]);

  // Car position — a DOM dot so it moves without a canvas repaint.
  const car = useMemo(() => {
    if (!parsed || !project || !lat || !lon) return null;
    if (dataT < 0 || dataT > parsed.duration) return null;
    const i = sampleIndexAt(parsed.t, dataT);
    if (i < 0) return null;
    const la = lat[i];
    const lo = lon[i];
    if (typeof la !== "number" || typeof lo !== "number") return null;
    if (!Number.isFinite(la) || !Number.isFinite(lo) || (la === 0 && lo === 0)) return null;
    const [x, y] = project(la, lo);
    const sv = speedCh?.values[i];
    return { x, y, speed: typeof sv === "number" && Number.isFinite(sv) ? sv : null };
  }, [parsed, project, lat, lon, dataT, speedCh]);

  // Click the map to seek: nearest GPS sample to the click point.
  const onClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!parsed || !project || !lat || !lon) return;
    const r = e.currentTarget.getBoundingClientRect();
    const cx = e.clientX - r.left;
    const cy = e.clientY - r.top;
    const n = Math.min(lat.length, lon.length);
    // Search only within the highlighted lap when one is isolated — a circuit
    // crosses itself, and "nearest point in this lap" is what you meant.
    const from = highlight ? highlight.a : 0;
    const to = highlight ? Math.min(highlight.b, n) : n;
    let bestI = -1;
    let bestD = Infinity;
    const stride = Math.max(1, Math.floor((to - from) / 3000));
    for (let i = from; i < to; i += stride) {
      const la = lat[i]!;
      const lo = lon[i]!;
      if (!Number.isFinite(la) || !Number.isFinite(lo) || (la === 0 && lo === 0)) continue;
      const [x, y] = project(la, lo);
      const d = (x - cx) ** 2 + (y - cy) ** 2;
      if (d < bestD) { bestD = d; bestI = i; }
    }
    // 30px grace radius so a stray click doesn't yank the playhead.
    if (bestI >= 0 && bestD < 900) onSeek(parsed.t[bestI]! + offset);
  };

  if (!parsed) {
    return (
      <Empty>Attach telemetry with GPS to see the track map.</Empty>
    );
  }
  if (!geo || !lat || !lon) {
    return <Empty>No GPS channels in this telemetry — nothing to map.</Empty>;
  }

  const speedUnit = speedCh?.unit ?? "km/h";
  const hi = highlight;

  return (
    <div className="flex flex-col h-full min-h-0">
      <div className="shrink-0 px-3.5 pt-3 pb-2 flex items-baseline justify-between gap-2">
        <div className="serif-italic text-[22px] leading-none text-foreground">Track</div>
        <div className="text-[11px] font-mono tabular text-muted-foreground">
          {hi ? `Lap ${hi.lap.lapNumber}` : "full session"}
        </div>
      </div>
      <div
        ref={wrapRef}
        className="relative flex-1 min-h-0 mx-2 mb-2 rounded-lg bg-foreground/[0.025] overflow-hidden cursor-crosshair"
        onClick={onClick}
        title="Click the trace to seek there"
      >
        <canvas ref={canvasRef} className="block absolute inset-0" />
        {car && (
          <span
            className="absolute w-2.5 h-2.5 rounded-full bg-white ring-2 ring-black/60 pointer-events-none shadow-[0_0_8px_rgba(255,255,255,0.6)]"
            style={{ left: car.x - 5, top: car.y - 5 }}
          />
        )}
        {/* Speed legend */}
        {hi && speedCh && (
          <div className="absolute right-2 bottom-2 flex items-center gap-1.5 pointer-events-none">
            <span className="text-[9px] font-mono tabular text-muted-foreground">
              {Math.round(minOf(speedCh.values, hi.a, hi.b))}
            </span>
            <span
              className="h-1.5 w-16 rounded-full"
              style={{
                background: `linear-gradient(to right, ${VIRIDIS.map((c) => `rgb(${c[0]},${c[1]},${c[2]})`).join(",")})`,
              }}
            />
            <span className="text-[9px] font-mono tabular text-muted-foreground">
              {Math.round(maxOf(speedCh.values, hi.a, hi.b))} {speedUnit}
            </span>
          </div>
        )}
        {/* Live speed readout */}
        {car?.speed !== null && car?.speed !== undefined && (
          <div className="absolute left-2 top-2 pointer-events-none">
            <div className="text-[20px] font-mono tabular text-foreground leading-none">
              {car.speed.toFixed(1)}
            </div>
            <div className="text-[10px] text-muted-foreground mt-0.5">{speedUnit}</div>
          </div>
        )}
      </div>
    </div>
  );
}

function minOf(a: Float64Array, from: number, to: number): number {
  let m = Infinity;
  for (let i = from; i <= to && i < a.length; i++) {
    const v = a[i];
    if (typeof v === "number" && Number.isFinite(v) && v < m) m = v;
  }
  return Number.isFinite(m) ? m : 0;
}

function maxOf(a: Float64Array, from: number, to: number): number {
  let m = -Infinity;
  for (let i = from; i <= to && i < a.length; i++) {
    const v = a[i];
    if (typeof v === "number" && Number.isFinite(v) && v > m) m = v;
  }
  return Number.isFinite(m) ? m : 0;
}

function Empty({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex flex-col h-full min-h-0">
      <div className="shrink-0 px-3.5 pt-3 pb-2">
        <div className="serif-italic text-[22px] leading-none text-foreground">Track</div>
      </div>
      <div className="flex-1 flex items-center justify-center px-6 text-center">
        <div className="text-[12px] text-muted-foreground leading-relaxed">{children}</div>
      </div>
    </div>
  );
}
