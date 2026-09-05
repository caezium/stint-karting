import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { RefObject } from "react";
import { api } from "../lib/api";
import type { Clip, Comment, Lap } from "../lib/types";
import { fmtLapTime } from "../lib/format";
import { sampleIndexAt, type ChannelKey, type ParsedTelemetry } from "@stint/shared/telemetry";
import { cumulativeDistance, lapIndexAt, type VideoLap } from "../lib/laps";

/**
 * Data panel — sits below the player. Shows N stacked channel charts, each with
 * its own scaled axis and a shared playhead line that tracks the video's
 * currentTime through the sync-offset transform.
 *
 *   data_time = video_time - syncOffsetSeconds
 *
 * (i.e. positive offset = data starts LATER in the video; if your action cam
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
  onClipUpdated: (clip: Clip, laps?: Lap[]) => void;
};

import { buildTrace, type Axis, type Scope } from "../lib/traces";
import { ChannelChart, DeltaChart, MAIN_COLOR, REF_COLOR } from "./TelemetryCharts";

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
        onClipUpdated(r.clip, r.laps);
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
      onClipUpdated(r.clip, r.laps);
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

  const traceFor = useCallback((lap: VideoLap | null) => parsed
    ? buildTrace(parsed.t, dist, lap ? { start: lap.startT - offset, end: lap.endT === null ? null : lap.endT - offset } : null, effectiveAxis)
    : null, [parsed, dist, offset, effectiveAxis]);

  const mainTrace = useMemo(
    () => traceFor(effectiveScope === "lap" ? activeLap : null),
    [traceFor, effectiveScope, activeLap],
  );
  const refTrace = useMemo(
    () => (effectiveScope === "lap" && refLap && refLap.id !== activeLap?.id ? traceFor(refLap) : null),
    [traceFor, effectiveScope, refLap, activeLap],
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
            <span className="text-muted-foreground"> — conversion pending</span>
          </div>
          {isOwner && (
            <div className="flex items-center gap-3">
            <button className="pill-ghost" disabled={!!uploading} onClick={async () => {
              setUploading({ name: "Converting", progress: 0 }); setError(null);
              try { const result = await api.convertClipData(clip.id); onClipUpdated(result.clip, result.laps); }
              catch (error) { setError(error instanceof Error ? error.message : "Conversion failed"); }
              finally { setUploading(null); }
            }}>{uploading ? "Converting…" : "Convert again"}</button>
            <button onClick={onRemove} className="text-[11px] text-muted-foreground hover:text-destructive transition" title="Remove">
              ✕
            </button>
            </div>
          )}
        </div>
        {error && <p role="alert" className="mt-2 text-sm text-destructive">{error}</p>}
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
              <label className="pill-ghost !py-0.5 !px-2 !text-[11px] cursor-pointer">
                {uploading ? `${Math.round(uploading.progress * 100)}%` : "Replace"}
                <input type="file" className="sr-only" aria-label="Replace telemetry" accept=".csv,.tsv,.txt,.xrk,.xrz,.drk" disabled={!!uploading} onChange={(e) => { const file = e.target.files?.[0]; if (file) void onUpload(file); e.target.value = ""; }} />
              </label>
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
