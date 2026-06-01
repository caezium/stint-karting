import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { RefObject } from "react";
import { api } from "../lib/api";
import type { Clip, Comment } from "../lib/types";
import {
  parseTelemetryClient,
  sampleIndexAt,
  type ChannelKey,
  type ParsedChannel,
  type ParsedTelemetry,
} from "../lib/telemetry";

/**
 * Data panel — sits below the player. Shows N stacked channel mini-charts,
 * each with its own scaled axis and a shared playhead line that tracks the
 * video's currentTime through the sync-offset transform.
 *
 *   data_time = video_time - syncOffsetSeconds
 *
 * (i.e. positive offset = data starts BEFORE the video; if your action cam
 * began recording 3.2s before the lap timer started, offset = 3.2.)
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
  currentTime: number;
  duration: number;
  isOwner: boolean;
  /** Comments are forwarded so each chart can render pins at the moments they were left. */
  comments?: Comment[];
  onSeek: (t: number) => void;
  onClipUpdated: (clip: Clip) => void;
};

export function DataPanel({ clip, currentTime, duration, isOwner, comments = [], onSeek, onClipUpdated }: Props) {
  const [collapsed, setCollapsed] = useState(false);
  const [parsed, setParsed] = useState<ParsedTelemetry | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorDocs, setErrorDocs] = useState<string | null>(null);
  const [uploading, setUploading] = useState<{ name: string; progress: number } | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [visible, setVisible] = useState<Set<ChannelKey>>(new Set());
  const fileRef = useRef<HTMLInputElement>(null);

  // Fetch + parse the telemetry CSV whenever the clip's data file id changes.
  useEffect(() => {
    if (!clip.data) {
      setParsed(null);
      return;
    }
    let cancel = false;
    setLoading(true);
    fetch(api.clipDataUrl(clip.id), { credentials: "include" })
      .then((r) => r.text())
      .then((text) => {
        if (cancel) return;
        const p = parseTelemetryClient(text);
        setParsed(p);
        // Default-visible channels: prefer Speed + the throttle/brake pair if present.
        const defaults: ChannelKey[] = [];
        if (p.channels.find((c) => c.key === "speed")) defaults.push("speed");
        if (p.channels.find((c) => c.key === "throttle")) defaults.push("throttle");
        if (p.channels.find((c) => c.key === "brake")) defaults.push("brake");
        if (defaults.length === 0 && p.channels.length > 0) defaults.push(p.channels[0]!.key);
        setVisible(new Set(defaults));
      })
      .catch(() => { if (!cancel) setError("Couldn't load telemetry CSV"); })
      .finally(() => { if (!cancel) setLoading(false); });
    return () => { cancel = true; };
  }, [clip.id, clip.data?.filename]);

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
    // syncOffset is video_t at data_t=0 -> currentTime exactly.
    void setOffset(currentTime);
  };
  const nudge = (delta: number) => {
    const cur = clip.data?.syncOffsetSeconds ?? 0;
    void setOffset(cur + delta);
  };
  const reset = () => void setOffset(0);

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
  const offset = clip.data.syncOffsetSeconds;
  const dataT = currentTime - offset;
  const inDataRange = parsed && dataT >= 0 && dataT <= parsed.duration;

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
        <span className="text-[11px] text-muted-foreground">·</span>
        <span className="text-[11px] text-muted-foreground">
          {formatBadge(clip.data.format)}
          <span className="mx-1.5">·</span>
          {clip.data.rowCount.toLocaleString()} samples
          <span className="mx-1.5">·</span>
          {clip.data.duration.toFixed(1)}s
        </span>
        <div className="ml-auto flex items-center gap-1.5">
          <SyncBadge inRange={!!inDataRange} dataT={dataT} duration={parsed?.duration ?? 0} />
          {isOwner && (
            <>
              <button onClick={markHere} className="pill-ghost !py-0.5 !px-2 !text-[11px]" title="Set data t=0 to current video time">
                Mark t=0 here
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
            {parsed && channels
              .filter((c) => visible.has(c.key))
              .map((c) => (
                <ChannelChart
                  key={c.key}
                  channel={c}
                  t={parsed.t}
                  dataT={dataT}
                  inRange={!!inDataRange}
                  duration={parsed.duration}
                  videoDuration={duration}
                  offset={offset}
                  comments={comments}
                  onSeek={onSeek}
                />
              ))}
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
            : <><span className="text-foreground/80">+ Drop telemetry file</span> <span className="opacity-60 ml-1">— CSV (AIM, RaceBox, GoPro TE, generic) or raw AIM .xrk / .xrz / .drk</span></>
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

// ---- The mini channel chart ------------------------------------------------

function ChannelChart({
  channel,
  t,
  dataT,
  inRange,
  duration,
  videoDuration,
  offset,
  comments,
  onSeek,
}: {
  channel: ParsedChannel;
  t: Float32Array;
  dataT: number;
  inRange: boolean;
  duration: number;
  videoDuration: number;
  offset: number;
  comments: Comment[];
  onSeek: (videoT: number) => void;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const [hoverPct, setHoverPct] = useState<number | null>(null);

  // Min/max with a tiny pad so values don't hug the edges.
  const { yMin, yMax } = useMemo(() => {
    if (channel.min === channel.max) return { yMin: channel.min - 1, yMax: channel.max + 1 };
    const pad = (channel.max - channel.min) * 0.05;
    return { yMin: channel.min - pad, yMax: channel.max + pad };
  }, [channel.min, channel.max]);

  // Repaint the time-series line whenever the channel data or container size
  // changes. We don't repaint on hover/playhead because those are drawn as
  // absolutely-positioned overlay elements outside the canvas.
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
      if (duration <= 0 || t.length === 0) return;

      // Downsample to ~w/2 pixel buckets via max/min envelope so the line stays
      // legible even at 50k samples. For each bucket we draw a vertical line
      // from min to max — this is the classic peak waveform look.
      const buckets = Math.max(64, Math.floor(w / 2));
      const samplesPerBucket = t.length / buckets;
      const yRange = yMax - yMin;
      const yOf = (v: number) => h - ((v - yMin) / yRange) * h;

      ctx.strokeStyle = channel.color;
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let bi = 0; bi < buckets; bi++) {
        const a = Math.floor(bi * samplesPerBucket);
        const b = Math.min(t.length, Math.floor((bi + 1) * samplesPerBucket));
        let lo = +Infinity;
        let hi = -Infinity;
        for (let i = a; i < b; i++) {
          const v = channel.values[i];
          if (typeof v !== "number" || !Number.isFinite(v)) continue;
          if (v < lo) lo = v;
          if (v > hi) hi = v;
        }
        if (!Number.isFinite(lo)) continue;
        const x = (bi / buckets) * w;
        if (hi === lo) {
          // Single sample / flat segment — connect with a line stroke instead.
          if (bi === 0) ctx.moveTo(x, yOf(lo));
          else ctx.lineTo(x, yOf(lo));
        } else {
          ctx.moveTo(x, yOf(lo));
          ctx.lineTo(x, yOf(hi));
        }
      }
      ctx.stroke();

      // Soft fill under the line for the speed/g channels — looks like flask's
      // bluey-white gradient on the scrubber, makes the chart feel less
      // engineering-textbook.
      if (channel.group === "speed" || channel.group === "input") {
        ctx.fillStyle = channel.color + "22";
        ctx.beginPath();
        ctx.moveTo(0, h);
        for (let bi = 0; bi < buckets; bi++) {
          const a = Math.floor(bi * samplesPerBucket);
          const b = Math.min(t.length, Math.floor((bi + 1) * samplesPerBucket));
          let hi = -Infinity;
          for (let i = a; i < b; i++) {
            const v = channel.values[i];
            if (typeof v !== "number" || !Number.isFinite(v)) continue;
            if (v > hi) hi = v;
          }
          if (!Number.isFinite(hi)) hi = yMin;
          const x = (bi / buckets) * w;
          ctx.lineTo(x, yOf(hi));
        }
        ctx.lineTo(w, h);
        ctx.closePath();
        ctx.fill();
      }
    }
  }, [channel, t, duration, yMin, yMax]);

  // Playhead position is data_time / data_duration. Out-of-range we hide it.
  const playPct = inRange && duration > 0 ? Math.max(0, Math.min(1, dataT / duration)) : null;

  // Sample the channel value at dataT for the readout. Binary search.
  const valueAt = useMemo(() => {
    if (!inRange) return null;
    const idx = sampleIndexAt(t, dataT);
    if (idx < 0) return null;
    const v = channel.values[idx];
    return typeof v === "number" && Number.isFinite(v) ? v : null;
  }, [t, channel.values, dataT, inRange]);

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
        const frac = (e.clientX - r.left) / r.width;
        // Map fraction-of-data back to video time
        const dataTargetT = frac * duration;
        const videoTargetT = dataTargetT + offset;
        if (Number.isFinite(videoTargetT)) {
          onSeek(Math.max(0, Math.min(videoDuration, videoTargetT)));
        }
      }}
      title={`${channel.display} — click to seek`}
    >
      <canvas ref={ref} className="block absolute inset-0" />
      {/* Label + current value */}
      <div className="absolute top-1 left-1.5 text-[10px] text-muted-foreground flex items-center gap-1.5 pointer-events-none">
        <span className="inline-block w-1.5 h-1.5 rounded-full" style={{ background: channel.color }} />
        <span>{channel.display}</span>
      </div>
      <div className="absolute top-1 right-1.5 text-[10px] font-mono tabular text-foreground pointer-events-none">
        {valueAt !== null ? <>{formatValue(valueAt, channel.key)} <span className="text-muted-foreground">{channel.unit}</span></> : <span className="text-muted-foreground">—</span>}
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
          className="absolute top-0 bottom-0 w-[1.5px] bg-foreground/90 pointer-events-none"
          style={{ left: `calc(${playPct * 100}% - 0.75px)` }}
        />
      )}
      {/* Comment markers — pinned at the data-time that maps to each top-level
       * comment's video-time (commentDataT = comment.t - offset). Renders as
       * thin green vertical strips with a small dot at top, always visible. */}
      {duration > 0 && comments
        .filter((c) => !c.parentCommentId && c.t !== null && !c.resolved)
        .map((c) => {
          const commentDataT = (c.t ?? 0) - offset;
          if (commentDataT < 0 || commentDataT > duration) return null;
          const pct = (commentDataT / duration) * 100;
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

function formatValue(v: number, key: string): string {
  if (key === "rpm") return Math.round(v).toLocaleString();
  if (key === "throttle" || key === "brake") return Math.round(v).toString();
  return v.toFixed(1);
}
