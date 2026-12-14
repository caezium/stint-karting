import { useEffect, useMemo, useRef, useState } from "react";
import type { Comment } from "@stint/shared";
import type { ParsedChannel } from "@stint/shared/telemetry";
import { fmtDelta } from "../lib/format";
import { valueAtX, elapsedAtX, type Trace, type Axis } from "../lib/traces";
export const MAIN_COLOR = "#4ade80";
export const REF_COLOR = "#60a5fa";

// ---- The channel chart -----------------------------------------------------

export function ChannelChart({
  channel,
  main,
  ref2,
  xMax,
  playX,
  axis,
  scoped,
  offset,
  videoDuration,
  comments,
  onSeekFrac,
  onSeek,
}: {
  channel: ParsedChannel;
  main: Trace;
  ref2: Trace | null;
  xMax: number;
  playX: number | null;
  axis: Axis;
  scoped: boolean;
  offset: number;
  videoDuration: number;
  comments: Comment[];
  onSeekFrac: (frac: number) => void;
  onSeek: (videoT: number) => void;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const [hoverPct, setHoverPct] = useState<number | null>(null);

  // Scale y to what's actually on screen. In lap scope that's the lap's own
  // range (plus the reference lap's), not the whole session's — otherwise one
  // pit-lane crawl squashes every lap's trace into the top third.
  const { yMin, yMax } = useMemo(() => {
    let lo = Infinity;
    let hi = -Infinity;
    const scan = (tr: Trace) => {
      for (let k = 0; k < tr.idx.length; k++) {
        const v = channel.values[tr.idx[k]!];
        if (typeof v !== "number" || !Number.isFinite(v)) continue;
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
    };
    scan(main);
    if (ref2) scan(ref2);
    if (!Number.isFinite(lo) || !Number.isFinite(hi)) return { yMin: 0, yMax: 1 };
    if (lo === hi) return { yMin: lo - 1, yMax: hi + 1 };
    const pad = (hi - lo) * 0.05;
    return { yMin: lo - pad, yMax: hi + pad };
  }, [channel.values, main, ref2]);

  useEffect(() => {
    const c = ref.current;
    const wrap = wrapRef.current;
    if (!c || !wrap) return;
    const ro = new ResizeObserver(() => paint());
    ro.observe(wrap);
    paint();
    return () => ro.disconnect();

    function paint() {
      const w = wrap!.clientWidth;
      const h = wrap!.clientHeight;
      const dpr = window.devicePixelRatio || 1;
      c!.width = w * dpr;
      c!.height = h * dpr;
      c!.style.width = `${w}px`;
      c!.style.height = `${h}px`;
      const ctx = c!.getContext("2d");
      if (!ctx) return;
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, w, h);
      if (xMax <= 0) return;

      const yRange = yMax - yMin;
      const yOf = (v: number) => h - ((v - yMin) / yRange) * h;

      // The reference lap goes down first so the current lap draws over it.
      if (ref2) drawTrace(ctx, ref2, REF_COLOR, false);
      drawTrace(ctx, main, scoped ? MAIN_COLOR : channel.color, !scoped);

      function drawTrace(
        c2: CanvasRenderingContext2D,
        tr: Trace,
        color: string,
        fill: boolean,
      ) {
        // Bucket by x pixel and draw a min/max envelope per bucket — keeps a
        // 50k-sample trace legible without drawing 50k line segments.
        const buckets = Math.max(64, Math.floor(w / 2));
        const lows = new Float64Array(buckets).fill(NaN);
        const highs = new Float64Array(buckets).fill(NaN);
        for (let k = 0; k < tr.idx.length; k++) {
          const v = channel.values[tr.idx[k]!];
          if (typeof v !== "number" || !Number.isFinite(v)) continue;
          const bi = Math.min(buckets - 1, Math.max(0, Math.floor((tr.x[k]! / xMax) * buckets)));
          const lo2 = lows[bi]!;
          const hi2 = highs[bi]!;
          lows[bi] = Number.isNaN(lo2) ? v : Math.min(lo2, v);
          highs[bi] = Number.isNaN(hi2) ? v : Math.max(hi2, v);
        }

        const trace = new Path2D();
        const envelope = new Path2D();
        let firstX: number | null = null;
        let lastX = 0;
        for (let bi = 0; bi < buckets; bi++) {
          const lo2 = lows[bi]!;
          const hi2 = highs[bi]!;
          if (Number.isNaN(lo2)) continue;
          const x = (bi / buckets) * w;
          const y = yOf(hi2);
          if (firstX === null) {
            firstX = x;
            trace.moveTo(x, y);
          } else {
            trace.lineTo(x, y);
          }
          if (hi2 !== lo2) {
            envelope.moveTo(x, y);
            envelope.lineTo(x, yOf(lo2));
          }
          lastX = x;
        }
        if (firstX === null) return;

        if (fill && (channel.group === "speed" || channel.group === "input")) {
          const area = new Path2D(trace);
          area.lineTo(lastX, h);
          area.lineTo(firstX, h);
          area.closePath();
          c2.fillStyle = color + "22";
          c2.fill(area);
        }

        c2.strokeStyle = color;
        c2.lineWidth = 1.25;
        c2.stroke(trace);
        c2.stroke(envelope);
      }
    }
  }, [channel, main, ref2, xMax, yMin, yMax, scoped]);

  const playPct = playX !== null && xMax > 0 ? Math.max(0, Math.min(1, playX / xMax)) : null;

  // Value readouts at the playhead — current lap and, when comparing, the
  // reference lap at the same point plus their difference.
  const readout = useMemo(() => {
    if (playX === null) return null;
    const mv = valueAtX(main, channel.values, playX);
    const rv = ref2 ? valueAtX(ref2, channel.values, playX) : null;
    return { mv, rv, delta: mv !== null && rv !== null ? mv - rv : null };
  }, [playX, main, ref2, channel.values]);

  return (
    <div
      ref={wrapRef}
      className="relative h-14 rounded-md bg-foreground/[0.025] hover:bg-foreground/[0.04] transition cursor-pointer"
      onMouseMove={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        setHoverPct((e.clientX - r.left) / r.width);
      }}
      onMouseLeave={() => setHoverPct(null)}
      onClick={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        onSeekFrac((e.clientX - r.left) / r.width);
      }}
      title={`${channel.display} — click to seek`}
    >
      <canvas ref={ref} className="block absolute inset-0" />
      {/* Label */}
      <div className="absolute top-1 left-1.5 text-[10px] text-muted-foreground flex items-center gap-1.5 pointer-events-none">
        <span className="inline-block w-1.5 h-1.5 rounded-full" style={{ background: scoped ? MAIN_COLOR : channel.color }} />
        <span>{channel.display}</span>
      </div>
      {/* Readouts */}
      <div className="absolute top-1 right-1.5 text-[10px] font-mono tabular pointer-events-none flex items-center gap-2">
        {readout?.mv !== null && readout?.mv !== undefined ? (
          <span style={{ color: scoped ? MAIN_COLOR : undefined }} className={scoped ? "" : "text-foreground"}>
            {formatValue(readout.mv, channel.key)} <span className="text-muted-foreground">{channel.unit}</span>
          </span>
        ) : (
          <span className="text-muted-foreground">—</span>
        )}
        {readout?.rv !== null && readout?.rv !== undefined && (
          <span style={{ color: REF_COLOR }}>{formatValue(readout.rv, channel.key)}</span>
        )}
        {readout?.delta !== null && readout?.delta !== undefined && (
          <span className="text-muted-foreground">Δ{fmtDelta(readout.delta, 1)}</span>
        )}
      </div>
      {/* Hover preview line */}
      {hoverPct !== null && (
        <div
          className="absolute top-0 bottom-0 w-px bg-foreground/15 pointer-events-none"
          style={{ left: `${hoverPct * 100}%` }}
        />
      )}
      {/* Playhead */}
      {playPct !== null && (
        <div
          className="absolute top-0 bottom-0 w-[1.5px] bg-warning pointer-events-none"
          style={{ left: `calc(${playPct * 100}% - 0.75px)` }}
        />
      )}
      {/* Comment markers — only meaningful on the session-wide time axis, where
       * x maps straight to data time. In lap/distance scope a comment's video
       * time has no single x, so we skip them rather than draw them wrong. */}
      {!scoped && axis === "time" && comments
        .filter((c) => !c.parentCommentId && c.t !== null && !c.resolved)
        .map((c) => {
          const commentDataT = (c.t ?? 0) - offset;
          if (commentDataT < 0 || commentDataT > xMax) return null;
          const pct = (commentDataT / xMax) * 100;
          return (
            <div
              key={c.id}
              className="absolute top-0 bottom-0 w-[2px] bg-success/70 hover:bg-success pointer-events-auto cursor-pointer transition-colors"
              style={{ left: `calc(${pct}% - 1px)` }}
              title={`${c.body.slice(0, 80)} — click to seek`}
              onClick={(e) => {
                e.stopPropagation();
                if (c.t !== null) onSeek(Math.max(0, Math.min(videoDuration, c.t)));
              }}
            >
              <span className="absolute -top-0.5 -left-0.5 w-[5px] h-[5px] rounded-full bg-success ring-1 ring-black/40" />
            </div>
          );
        })}
    </div>
  );
}

/**
 * Delta-time trace: at every point around the lap, how far ahead or behind the
 * reference lap you are. Negative (below the line) is faster.
 *
 * Only valid on the distance axis — see the note at the top of this file.
 */
export function DeltaChart({
  main,
  ref2,
  xMax,
  playX,
  onSeekFrac,
}: {
  main: Trace;
  ref2: Trace;
  xMax: number;
  playX: number | null;
  onSeekFrac: (frac: number) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);

  // Sample the delta on an even distance grid so the trace is smooth.
  const delta = useMemo(() => {
    const steps = 400;
    const out = new Float64Array(steps).fill(NaN);
    for (let s = 0; s < steps; s++) {
      const x = (s / (steps - 1)) * xMax;
      const em = elapsedAtX(main, x);
      const er = elapsedAtX(ref2, x);
      if (em === null || er === null) continue;
      out[s] = em - er;
    }
    return out;
  }, [main, ref2, xMax]);

  const bounds = useMemo(() => {
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = 0; i < delta.length; i++) {
      const v = delta[i]!;
      if (!Number.isFinite(v)) continue;
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    if (!Number.isFinite(lo)) return { lo: -0.5, hi: 0.5 };
    // Always keep zero on screen — the whole point is which side of it you're on.
    lo = Math.min(lo, 0);
    hi = Math.max(hi, 0);
    const pad = Math.max(0.05, (hi - lo) * 0.15);
    return { lo: lo - pad, hi: hi + pad };
  }, [delta]);

  useEffect(() => {
    const c = canvasRef.current;
    const wrap = wrapRef.current;
    if (!c || !wrap) return;
    const ro = new ResizeObserver(() => paint());
    ro.observe(wrap);
    paint();
    return () => ro.disconnect();

    function paint() {
      const w = wrap!.clientWidth;
      const h = wrap!.clientHeight;
      const dpr = window.devicePixelRatio || 1;
      c!.width = w * dpr;
      c!.height = h * dpr;
      c!.style.width = `${w}px`;
      c!.style.height = `${h}px`;
      const ctx = c!.getContext("2d");
      if (!ctx) return;
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, w, h);

      const range = bounds.hi - bounds.lo;
      const yOf = (v: number) => h - ((v - bounds.lo) / range) * h;

      // Zero line
      const y0 = yOf(0);
      ctx.strokeStyle = "rgba(250,250,250,0.22)";
      ctx.setLineDash([3, 3]);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, y0);
      ctx.lineTo(w, y0);
      ctx.stroke();
      ctx.setLineDash([]);

      // The trace, coloured by which side of zero it's on: green = gaining.
      ctx.lineWidth = 1.5;
      let started = false;
      ctx.beginPath();
      for (let s = 0; s < delta.length; s++) {
        const v = delta[s]!;
        if (!Number.isFinite(v)) { started = false; continue; }
        const x = (s / (delta.length - 1)) * w;
        const y = yOf(v);
        if (!started) { ctx.moveTo(x, y); started = true; }
        else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = MAIN_COLOR;
      ctx.stroke();
    }
  }, [delta, bounds]);

  const playPct = playX !== null && xMax > 0 ? Math.max(0, Math.min(1, playX / xMax)) : null;
  const deltaAtPlay = useMemo(() => {
    if (playX === null) return null;
    const em = elapsedAtX(main, playX);
    const er = elapsedAtX(ref2, playX);
    return em === null || er === null ? null : em - er;
  }, [playX, main, ref2]);

  return (
    <div
      ref={wrapRef}
      className="relative h-14 rounded-md bg-foreground/[0.025] hover:bg-foreground/[0.04] transition cursor-pointer"
      onClick={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        onSeekFrac((e.clientX - r.left) / r.width);
      }}
      title="Time gained or lost against the reference lap — below the line is faster"
    >
      <canvas ref={canvasRef} className="block absolute inset-0" />
      <div className="absolute top-1 left-1.5 text-[10px] text-muted-foreground pointer-events-none">
        Δt vs reference
      </div>
      <div className="absolute top-1 right-1.5 text-[10px] font-mono tabular pointer-events-none">
        {deltaAtPlay === null ? (
          <span className="text-muted-foreground">—</span>
        ) : (
          <span className={deltaAtPlay <= 0 ? "text-success" : "text-destructive"}>
            {fmtDelta(deltaAtPlay)} s
          </span>
        )}
      </div>
      {playPct !== null && (
        <div
          className="absolute top-0 bottom-0 w-[1.5px] bg-warning pointer-events-none"
          style={{ left: `calc(${playPct * 100}% - 0.75px)` }}
        />
      )}
    </div>
  );
}

function formatValue(v: number, key: string): string {
  if (key === "rpm") return Math.round(v).toLocaleString();
  if (key === "throttle" || key === "brake") return Math.round(v).toString();
  return v.toFixed(1);
}
