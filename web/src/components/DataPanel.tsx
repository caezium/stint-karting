import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { RefObject } from "react";
import { api } from "../lib/api";
import type { Clip, Comment } from "../lib/types";
import { fmtDelta, fmtLapTime } from "../lib/format";
import { sampleIndexAt, type ChannelKey, type ParsedChannel, type ParsedTelemetry } from "../lib/telemetry";
import { cumulativeDistance, lapIndexAt, type VideoLap } from "../lib/laps";

/**
 * Data panel — sits below the player. Shows N stacked channel charts, each with
 * its own scaled axis and a shared playhead line that tracks the video's
 * currentTime through the sync-offset transform.
 *
 *   data_time = video_time - syncOffsetSeconds
 *
 * (i.e. positive offset = data starts BEFORE the video; if your action cam
 * began recording 3.2s before the lap timer started, offset = 3.2.)
 *
 * Two axis domains, borrowed from LapInsight's DIST/TIME toggle:
 *
 *   SESSION  — the whole file, x = data time. The original behaviour.
 *   LAP      — just the lap you're in, x = seconds into the lap, or metres
 *              travelled when you flip to DIST.
 *
 * Distance is the one that matters for comparison. Two laps plotted against
 * time only ever diverge at the end; plotted against distance, corner N lines
 * up with corner N and you can read where the time actually went. That's also
 * why the delta trace only appears on the DIST axis — against time, "elapsed
 * time at time t" is t in both laps, so the delta is identically zero.
 *
 * Owner can:
 *   - upload / replace / remove a CSV (drag-drop, file picker)
 *   - mark the current video time as data t=0 ("Mark t=0 here")
 *   - nudge the offset ± 0.05 / 1 s
 *   - reset the offset to 0
 *
 * Guests just watch the synced playhead.
 */

type Props = {
  clip: Clip;
  /** Parsed telemetry, owned by the clip page so the track map shares one parse. */
  parsed: ParsedTelemetry | null;
  loading: boolean;
  currentTime: number;
  duration: number;
  isOwner: boolean;
  /** Comments are forwarded so each chart can render pins at the moments they were left. */
  comments?: Comment[];
  laps?: VideoLap[];
  /** Lap being compared against, if any. */
  referenceLapId?: string | null;
  onSeek: (t: number) => void;
  onClipUpdated: (clip: Clip) => void;
};

/** A resolved x-domain: sample indices paired with their x coordinate. */
type Trace = {
  idx: Int32Array;
  x: Float32Array;
  /** Elapsed seconds since the start of the trace, parallel to idx. */
  elapsed: Float32Array;
};

type Axis = "time" | "dist";
type Scope = "session" | "lap";

const MAIN_COLOR = "#4ade80";  // current lap — green, like LapInsight
const REF_COLOR = "#60a5fa";   // reference lap — blue

export function DataPanel({
  clip,
  parsed,
  loading,
  currentTime,
  duration,
  isOwner,
  comments = [],
  laps = [],
  referenceLapId = null,
  onSeek,
  onClipUpdated,
}: Props) {
  const [collapsed, setCollapsed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorDocs, setErrorDocs] = useState<string | null>(null);
  const [uploading, setUploading] = useState<{ name: string; progress: number } | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [visible, setVisible] = useState<Set<ChannelKey>>(new Set());
  const [scope, setScope] = useState<Scope>("session");
  const [axis, setAxis] = useState<Axis>("time");
  const fileRef = useRef<HTMLInputElement>(null);

  // Default-visible channels: Speed plus the throttle/brake pair when present.
  useEffect(() => {
    if (!parsed) return;
    const defaults: ChannelKey[] = [];
    if (parsed.channels.find((c) => c.key === "speed")) defaults.push("speed");
    if (parsed.channels.find((c) => c.key === "throttle")) defaults.push("throttle");
    if (parsed.channels.find((c) => c.key === "brake")) defaults.push("brake");
    if (defaults.length === 0 && parsed.channels.length > 0) defaults.push(parsed.channels[0]!.key);
    setVisible(new Set(defaults));
  }, [parsed]);

  const onUpload = useCallback(
    async (file: File) => {
      if (!isOwner) return;
      setError(null);
      setErrorDocs(null);
      setUploading({ name: file.name, progress: 0 });
      try {
        const r = await api.uploadClipData(clip.id, file, (frac) => {
          setUploading({ name: file.name, progress: frac });
        });
        onClipUpdated(r.clip);
      } catch (e) {
        const err = e as Error & { docs?: string; clip?: Clip };
        setError(err.message);
        if (err.docs) setErrorDocs(err.docs);
        // Even on 422 the server still attaches a clip with format=aim_xrk_unconverted
        // so the panel can show "raw .xrk on file, convert me" affordances.
        if (err.clip) onClipUpdated(err.clip);
      } finally {
        setUploading(null);
      }
    },
    [isOwner, clip.id, onClipUpdated],
  );

  const onRemove = async () => {
    if (!confirm("Remove the telemetry data?")) return;
    try {
      const r = await api.deleteClipData(clip.id);
      onClipUpdated(r.clip);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  // Manual-sync mutations
  const setOffset = async (next: number) => {
    try {
      const r = await api.setClipDataSync(clip.id, next);
      onClipUpdated(r.clip);
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const markHere = () => {
    if (!parsed || parsed.t.length === 0) return;
    // After this call, data t=0 lines up with current video time.
    void setOffset(currentTime);
  };
  const nudge = (delta: number) => {
    const cur = clip.data?.syncOffsetSeconds ?? 0;
    void setOffset(cur + delta);
  };
  const reset = () => void setOffset(0);

  const offset = clip.data?.syncOffsetSeconds ?? 0;
  const dataT = currentTime - offset;

  // Cumulative GPS distance, for the DIST axis. Computed once per file.
  const dist = useMemo(() => {
    if (!parsed) return null;
    const lat = parsed.channels.find((c) => c.key === "lat")?.values;
    const lon = parsed.channels.find((c) => c.key === "lon")?.values;
    if (!lat || !lon) return null;
    return cumulativeDistance(lat, lon);
  }, [parsed]);
  const hasDistance = dist !== null;

  // Which lap the playhead is inside, and which lap we're comparing to.
  const activeLap = useMemo(() => {
    const i = lapIndexAt(laps, currentTime);
    return i < 0 ? null : laps[i]!;
  }, [laps, currentTime]);
  const refLap = useMemo(
    () => laps.find((l) => l.id === referenceLapId) ?? null,
    [laps, referenceLapId],
  );

  // Picking a reference lap only pays off on the distance axis, so go there.
  // Keyed on the id rather than the lap object so a websocket lap refresh
  // doesn't yank the user back out of a scope they chose by hand.
  useEffect(() => {
    if (referenceLapId && hasDistance) {
      setScope("lap");
      setAxis("dist");
    }
  }, [referenceLapId, hasDistance]);

  const effectiveScope: Scope = scope === "lap" && activeLap ? "lap" : "session";
  const effectiveAxis: Axis = effectiveScope === "lap" && hasDistance ? axis : "time";

  /** Build the trace for a lap (or the whole session) in the chosen domain. */
  const buildTrace = useCallback(
    (lap: VideoLap | null): Trace | null => {
      if (!parsed || parsed.t.length === 0) return null;
      const t = parsed.t;
      let a = 0;
      let b = t.length - 1;
      if (lap) {
        a = sampleIndexAt(t, lap.startT - offset);
        b = sampleIndexAt(t, (lap.endT ?? Infinity) - offset);
        if (b <= a) return null;
      }
      const n = b - a + 1;
      const idx = new Int32Array(n);
      const x = new Float32Array(n);
      const elapsed = new Float32Array(n);
      const t0 = t[a]!;
      const d0 = dist ? dist[a]! : 0;
      for (let k = 0; k < n; k++) {
        const i = a + k;
        idx[k] = i;
        elapsed[k] = t[i]! - t0;
        x[k] = effectiveAxis === "dist" && dist ? dist[i]! - d0 : lap ? t[i]! - t0 : t[i]!;
      }
      return { idx, x, elapsed };
    },
    [parsed, offset, dist, effectiveAxis],
  );

  const mainTrace = useMemo(
    () => buildTrace(effectiveScope === "lap" ? activeLap : null),
    [buildTrace, effectiveScope, activeLap],
  );
  const refTrace = useMemo(
    () => (effectiveScope === "lap" && refLap && refLap.id !== activeLap?.id ? buildTrace(refLap) : null),
    [buildTrace, effectiveScope, refLap, activeLap],
  );

  // x-domain max spans both traces so they share one axis.
  const xMax = useMemo(() => {
    const m = mainTrace ? mainTrace.x[mainTrace.x.length - 1] ?? 0 : 0;
    const r = refTrace ? refTrace.x[refTrace.x.length - 1] ?? 0 : 0;
    return Math.max(m, r, 1e-6);
  }, [mainTrace, refTrace]);

  // Playhead x in the current domain.
  const playX = useMemo(() => {
    if (!parsed || !mainTrace) return null;
    if (dataT < 0 || dataT > parsed.duration) return null;
    const i = sampleIndexAt(parsed.t, dataT);
    if (i < 0) return null;
    // Locate i inside the trace's index window.
    const first = mainTrace.idx[0]!;
    const last = mainTrace.idx[mainTrace.idx.length - 1]!;
    if (i < first || i > last) return null;
    return mainTrace.x[i - first] ?? null;
  }, [parsed, mainTrace, dataT]);

  /** Seek from a fraction across the x-domain, back through to video time. */
  const seekFromX = useCallback(
    (frac: number) => {
      if (!parsed || !mainTrace) return;
      const targetX = Math.max(0, Math.min(1, frac)) * xMax;
      // x is monotonic in both domains, so a scan-to-nearest is fine and avoids
      // a special case for the distance axis's uneven spacing.
      let bestK = 0;
      let bestD = Infinity;
      for (let k = 0; k < mainTrace.x.length; k++) {
        const d = Math.abs(mainTrace.x[k]! - targetX);
        if (d < bestD) { bestD = d; bestK = k; }
      }
      const videoT = parsed.t[mainTrace.idx[bestK]!]! + offset;
      if (Number.isFinite(videoT)) onSeek(Math.max(0, Math.min(duration || videoT, videoT)));
    },
    [parsed, mainTrace, xMax, offset, onSeek, duration],
  );

  // No data uploaded yet: show the empty drop state.
  if (!clip.data) {
    if (!isOwner) return null;
    return (
      <DropZone
        dragOver={dragOver}
        onDragOver={() => setDragOver(true)}
        onDragLeave={() => setDragOver(false)}
        onDrop={(f) => { setDragOver(false); void onUpload(f); }}
        fileRef={fileRef}
        uploading={uploading}
        error={error}
        errorDocs={errorDocs}
      />
    );
  }

  // .xrk uploaded but conversion failed: server stores the binary and tags
  // the format `aim_xrk_unconverted`. Show the actionable docs panel and let
  // the owner remove / re-attempt.
  if (clip.data.format === "aim_xrk_unconverted") {
    return (
      <div className="border-t border-border bg-background px-4 py-3">
        <div className="flex items-center justify-between">
          <div className="text-[12px] text-foreground">
            <span className="font-medium">AIM .xrk uploaded</span>
            <span className="text-muted-foreground"> — converter not configured</span>
          </div>
          {isOwner && (
            <button onClick={onRemove} className="text-[11px] text-muted-foreground hover:text-destructive transition" title="Remove">
              ✕
            </button>
          )}
        </div>
        <pre className="mt-2 text-[11px] leading-snug text-muted-foreground whitespace-pre-wrap font-mono">
{errorDocs ??
`AIM .xrk binaries need libxrk to convert.
  1. pip install libxrk in any Python ≥3.10, then set STINT_XRK_PYTHON=<path>.
  2. Convert externally with OpenLap (xrk_convert.py) and drop the resulting CSV.
Your .xrk is saved server-side so you can re-attempt without re-uploading.`}
        </pre>
      </div>
    );
  }

  const channels = parsed?.channels ?? [];
  const inDataRange = parsed && dataT >= 0 && dataT <= parsed.duration;
  const showDelta = effectiveAxis === "dist" && refTrace !== null;

  return (
    <div className="border-t border-border bg-background">
      {/* Header */}
      <div className="flex items-center gap-2 px-4 h-9 border-b border-border">
        <button
          onClick={() => setCollapsed((v) => !v)}
          className="text-[12px] text-muted-foreground hover:text-foreground transition flex items-center gap-1.5"
          title={collapsed ? "Expand data panel" : "Collapse data panel"}
        >
          <svg width="11" height="11" viewBox="0 0 11 11" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className={`transition-transform ${collapsed ? "-rotate-90" : ""}`}>
            <path d="M2 4 L5.5 7.5 L9 4" />
          </svg>
          <span>Data</span>
        </button>

        {/* Scope + axis toggles */}
        {laps.length > 0 && (
          <Segmented
            options={[
              { key: "session", label: "SESSION" },
              { key: "lap", label: "LAP", disabled: !activeLap, title: activeLap ? undefined : "Move the playhead inside a lap" },
            ]}
            value={effectiveScope}
            onChange={(v) => setScope(v as Scope)}
          />
        )}
        {effectiveScope === "lap" && (
          <Segmented
            options={[
              { key: "time", label: "TIME" },
              { key: "dist", label: "DIST", disabled: !hasDistance, title: hasDistance ? undefined : "No GPS channels — can't measure distance" },
            ]}
            value={effectiveAxis}
            onChange={(v) => setAxis(v as Axis)}
          />
        )}

        {/* Which lap(s) the chart is showing */}
        {effectiveScope === "lap" && activeLap && (
          <span className="text-[11px] font-mono tabular flex items-center gap-2">
            <span style={{ color: MAIN_COLOR }}>
              Lap {activeLap.lapNumber} {fmtLapTime(activeLap.lapTime)}
            </span>
            {refLap && refLap.id !== activeLap.id && (
              <span style={{ color: REF_COLOR }}>
                vs {refLap.lapNumber} {fmtLapTime(refLap.lapTime)}
              </span>
            )}
          </span>
        )}
        {effectiveScope === "session" && (
          <span className="text-[11px] text-muted-foreground">
            {formatBadge(clip.data.format)}
            <span className="mx-1.5">·</span>
            {clip.data.rowCount.toLocaleString()} samples
            <span className="mx-1.5">·</span>
            {clip.data.duration.toFixed(1)}s
          </span>
        )}

        <div className="ml-auto flex items-center gap-1.5">
          <SyncBadge inRange={!!inDataRange} dataT={dataT} duration={parsed?.duration ?? 0} />
          {isOwner && (
            <>
              <button onClick={markHere} className="pill-ghost !py-0.5 !px-2 !text-[11px]" title="Set data t=0 to current video time">
                Align
              </button>
              <NudgeControls onNudge={nudge} onReset={reset} offset={offset} />
              <button onClick={onRemove} className="text-[11px] text-muted-foreground hover:text-destructive transition ml-1" title="Remove telemetry">
                ✕
              </button>
            </>
          )}
        </div>
      </div>

      {!collapsed && (
        <div className="px-2 pb-2">
          {/* Channel chips — multi-select which series to render */}
          <div className="flex flex-wrap items-center gap-1 px-1 py-1.5">
            {channels.map((c) => {
              const on = visible.has(c.key);
              return (
                <button
                  key={c.key}
                  onClick={() => {
                    setVisible((s) => {
                      const next = new Set(s);
                      if (next.has(c.key)) next.delete(c.key);
                      else next.add(c.key);
                      return next;
                    });
                  }}
                  className={`text-[11px] px-2 py-0.5 rounded-full transition border ${
                    on
                      ? "border-foreground/30 text-foreground bg-foreground/10"
                      : "border-border text-muted-foreground hover:text-foreground"
                  }`}
                  title={`${c.display}${c.unit ? ` (${c.unit})` : ""}`}
                  style={on ? { borderColor: c.color + "55" } : undefined}
                >
                  <span className="inline-block w-1.5 h-1.5 rounded-full mr-1.5 align-middle" style={{ background: c.color }} />
                  {c.display}
                </button>
              );
            })}
            {channels.length === 0 && loading && (
              <span className="text-[11px] text-muted-foreground px-2">Loading samples…</span>
            )}
            {channels.length === 0 && !loading && (
              <span className="text-[11px] text-muted-foreground px-2">No recognized channels in this CSV.</span>
            )}
          </div>

          {/* The stack of charts */}
          <div className="space-y-0.5">
            {parsed && mainTrace && channels
              .filter((c) => visible.has(c.key))
              .map((c) => (
                <ChannelChart
                  key={c.key}
                  channel={c}
                  main={mainTrace}
                  ref2={refTrace}
                  xMax={xMax}
                  playX={playX}
                  axis={effectiveAxis}
                  scoped={effectiveScope === "lap"}
                  offset={offset}
                  videoDuration={duration}
                  comments={comments}
                  onSeekFrac={seekFromX}
                  onSeek={onSeek}
                />
              ))}
            {showDelta && parsed && mainTrace && refTrace && (
              <DeltaChart
                main={mainTrace}
                ref2={refTrace}
                xMax={xMax}
                playX={playX}
                onSeekFrac={seekFromX}
              />
            )}
            {/* x-axis ticks */}
            {parsed && mainTrace && visible.size > 0 && (
              <AxisTicks xMax={xMax} axis={effectiveAxis} scoped={effectiveScope === "lap"} />
            )}
          </div>
        </div>
      )}

      {error && (
        <div className="px-3 pb-2 text-[11px] text-destructive flex items-center justify-between">
          <span>{error}</span>
          <button onClick={() => setError(null)} className="text-muted-foreground hover:text-foreground">✕</button>
        </div>
      )}
    </div>
  );
}

function Segmented({
  options,
  value,
  onChange,
}: {
  options: { key: string; label: string; disabled?: boolean; title?: string }[];
  value: string;
  onChange: (k: string) => void;
}) {
  return (
    <div className="flex items-center rounded-md border border-border overflow-hidden shrink-0">
      {options.map((o) => (
        <button
          key={o.key}
          onClick={() => !o.disabled && onChange(o.key)}
          disabled={o.disabled}
          title={o.title}
          className={`text-[9.5px] tracking-[0.08em] px-1.5 py-[3px] transition-colors ${
            value === o.key
              ? "bg-foreground/12 text-foreground"
              : o.disabled
                ? "text-muted-foreground/35 cursor-not-allowed"
                : "text-muted-foreground hover:text-foreground"
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

function AxisTicks({ xMax, axis, scoped }: { xMax: number; axis: Axis; scoped: boolean }) {
  const ticks = useMemo(() => {
    const count = 5;
    const out: { frac: number; label: string }[] = [];
    for (let i = 1; i < count; i++) {
      const frac = i / count;
      const v = frac * xMax;
      out.push({
        frac,
        label: axis === "dist" ? `${Math.round(v)} m` : scoped ? `${v.toFixed(1)}s` : `${Math.round(v)}s`,
      });
    }
    return out;
  }, [xMax, axis, scoped]);
  return (
    <div className="relative h-4 mt-0.5">
      {ticks.map((tk) => (
        <span
          key={tk.frac}
          className="absolute top-0 text-[9px] font-mono tabular text-muted-foreground/60 -translate-x-1/2"
          style={{ left: `${tk.frac * 100}%` }}
        >
          {tk.label}
        </span>
      ))}
    </div>
  );
}

function formatBadge(fmt: string | null | undefined): string {
  switch (fmt) {
    case "aim_csv": return "AIM";
    case "racebox_csv": return "RaceBox";
    case "gopro_te": return "GoPro TE";
    case "generic_csv": return "CSV";
    default: return "CSV";
  }
}

function SyncBadge({ inRange, dataT, duration }: { inRange: boolean; dataT: number; duration: number }) {
  return (
    <span
      className={`text-[10px] font-mono tabular px-1.5 py-px rounded ${
        inRange ? "bg-foreground/10 text-foreground" : "bg-foreground/5 text-muted-foreground"
      }`}
      title={inRange ? "Video time is inside the data range" : "Video time is outside the data range — set the sync offset"}
    >
      {inRange ? "in sync" : "out of range"}
      <span className="opacity-60 ml-1.5">
        {dataT >= 0 && dataT <= duration ? `${dataT.toFixed(2)}s` : "—"}
      </span>
    </span>
  );
}

function NudgeControls({ onNudge, onReset, offset }: { onNudge: (d: number) => void; onReset: () => void; offset: number }) {
  return (
    <div className="flex items-center gap-0.5 pl-1 border-l border-border">
      <button onClick={() => onNudge(-1)} className="icon-btn !w-6 !h-6 text-[11px]" title="-1s">−1s</button>
      <button onClick={() => onNudge(-0.05)} className="icon-btn !w-6 !h-6 text-[11px]" title="-0.05s">−</button>
      <span className="text-[11px] font-mono tabular text-muted-foreground px-1 min-w-[64px] text-center" title="Sync offset (s)">
        {offset >= 0 ? "+" : ""}{offset.toFixed(2)}s
      </span>
      <button onClick={() => onNudge(0.05)} className="icon-btn !w-6 !h-6 text-[11px]" title="+0.05s">+</button>
      <button onClick={() => onNudge(1)} className="icon-btn !w-6 !h-6 text-[11px]" title="+1s">+1s</button>
      <button onClick={onReset} className="text-[10px] text-muted-foreground hover:text-foreground ml-1" title="Reset to 0">↺</button>
    </div>
  );
}

function DropZone({
  dragOver,
  onDragOver,
  onDragLeave,
  onDrop,
  fileRef,
  uploading,
  error,
  errorDocs,
}: {
  dragOver: boolean;
  onDragOver: () => void;
  onDragLeave: () => void;
  onDrop: (f: File) => void;
  fileRef: RefObject<HTMLInputElement | null>;
  uploading: { name: string; progress: number } | null;
  error: string | null;
  errorDocs?: string | null;
}) {
  return (
    <div className="border-t border-border bg-background">
      <label
        onDragOver={(e) => { e.preventDefault(); onDragOver(); }}
        onDragLeave={onDragLeave}
        onDrop={(e) => {
          e.preventDefault();
          const f = e.dataTransfer.files?.[0];
          if (f) onDrop(f);
        }}
        className={`block px-4 py-3 text-center cursor-pointer transition ${
          dragOver ? "bg-foreground/[0.06]" : "hover:bg-foreground/[0.04]"
        }`}
      >
        <input
          ref={fileRef as unknown as React.Ref<HTMLInputElement>}
          type="file"
          accept=".csv,.tsv,.txt,.xrk,.xrz,.drk,text/csv,application/octet-stream"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) onDrop(f);
            if (fileRef.current) fileRef.current.value = "";
          }}
        />
        <div className="text-[12px] text-muted-foreground">
          {uploading
            ? <>Uploading {uploading.name} · {Math.round(uploading.progress * 100)}%</>
            : <><span className="text-foreground/80">+ Drop telemetry file</span> <span className="opacity-60 ml-1">— CSV (AIM, RaceBox, GoPro TE, generic) or raw AIM .xrk / .xrz / .drk. A lap counter becomes your lap list.</span></>
          }
        </div>
        {uploading && (
          <div className="mx-auto mt-1.5 max-w-md h-0.5 bg-foreground/8 rounded-full overflow-hidden">
            <div className="h-full bg-foreground transition-[width]" style={{ width: `${uploading.progress * 100}%` }} />
          </div>
        )}
        {error && <div className="mt-1 text-[11px] text-destructive">{error}</div>}
        {errorDocs && (
          <pre className="mt-1.5 text-[11px] leading-snug text-muted-foreground whitespace-pre-wrap font-mono text-left max-w-xl mx-auto">
            {errorDocs}
          </pre>
        )}
      </label>
    </div>
  );
}

// ---- Trace sampling --------------------------------------------------------

/** Value of a channel at an x coordinate within a trace, linearly interpolated. */
function valueAtX(trace: Trace, values: Float32Array, targetX: number): number | null {
  const k = indexAtX(trace, targetX);
  if (k < 0) return null;
  const v = values[trace.idx[k]!];
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

/** Nearest trace position for an x coordinate. Binary search — x is monotonic. */
function indexAtX(trace: Trace, targetX: number): number {
  const x = trace.x;
  if (x.length === 0) return -1;
  if (targetX <= x[0]!) return 0;
  if (targetX >= x[x.length - 1]!) return x.length - 1;
  let lo = 0;
  let hi = x.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (x[mid]! <= targetX) lo = mid;
    else hi = mid;
  }
  return targetX - x[lo]! <= x[hi]! - targetX ? lo : hi;
}

/** Elapsed seconds at an x coordinate, interpolated between samples. */
function elapsedAtX(trace: Trace, targetX: number): number | null {
  const x = trace.x;
  if (x.length < 2) return null;
  if (targetX < x[0]! || targetX > x[x.length - 1]!) return null;
  const k = indexAtX(trace, targetX);
  // Interpolate against the neighbour on the correct side so the delta trace is
  // smooth rather than stepping at each sample.
  const k2 = x[k]! <= targetX ? Math.min(x.length - 1, k + 1) : Math.max(0, k - 1);
  if (k2 === k) return trace.elapsed[k] ?? null;
  const x1 = x[k]!;
  const x2 = x[k2]!;
  if (x2 === x1) return trace.elapsed[k] ?? null;
  const f = (targetX - x1) / (x2 - x1);
  const e1 = trace.elapsed[k]!;
  const e2 = trace.elapsed[k2]!;
  return e1 + (e2 - e1) * f;
}

// ---- The channel chart -----------------------------------------------------

function ChannelChart({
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
        const lows = new Float32Array(buckets).fill(NaN);
        const highs = new Float32Array(buckets).fill(NaN);
        for (let k = 0; k < tr.idx.length; k++) {
          const v = channel.values[tr.idx[k]!];
          if (typeof v !== "number" || !Number.isFinite(v)) continue;
          const bi = Math.min(buckets - 1, Math.max(0, Math.floor((tr.x[k]! / xMax) * buckets)));
          const lo2 = lows[bi]!;
          const hi2 = highs[bi]!;
          lows[bi] = Number.isNaN(lo2) ? v : Math.min(lo2, v);
          highs[bi] = Number.isNaN(hi2) ? v : Math.max(hi2, v);
        }

        c2.strokeStyle = color;
        c2.lineWidth = 1.25;
        c2.beginPath();
        let started = false;
        for (let bi = 0; bi < buckets; bi++) {
          const lo2 = lows[bi]!;
          const hi2 = highs[bi]!;
          if (Number.isNaN(lo2)) continue;
          const x = (bi / buckets) * w;
          if (hi2 === lo2) {
            if (!started) { c2.moveTo(x, yOf(lo2)); started = true; }
            else c2.lineTo(x, yOf(lo2));
          } else {
            c2.moveTo(x, yOf(lo2));
            c2.lineTo(x, yOf(hi2));
            started = false;
          }
        }
        c2.stroke();

        if (fill && (channel.group === "speed" || channel.group === "input")) {
          c2.fillStyle = color + "22";
          c2.beginPath();
          c2.moveTo(0, h);
          for (let bi = 0; bi < buckets; bi++) {
            const hi2 = highs[bi]!;
            const x = (bi / buckets) * w;
            c2.lineTo(x, Number.isNaN(hi2) ? h : yOf(hi2));
          }
          c2.lineTo(w, h);
          c2.closePath();
          c2.fill();
        }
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
function DeltaChart({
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
    const out = new Float32Array(steps).fill(NaN);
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
