import { useEffect, useMemo, useRef, useState } from "react";
import { decodePeaks, fmtClockMs } from "../lib/audio";

/**
 * Inline voice-note playback widget shown inside a comment when it has audio.
 *   ▶ [▁▂▆█▆▂▁ waveform] 0:14  1×
 *
 * The waveform fills the available width (bars flex to fit), so it never
 * overflows the feedback card. The speed control cycles 1×/1.5×/2× like flask.
 */

/** Bucket a peaks array down to `n` bars (max per bucket) so it fits the row. */
function downsample(peaks: number[], n: number): number[] {
  if (peaks.length <= n) return peaks;
  const out = new Array(n).fill(0);
  for (let i = 0; i < n; i++) {
    const lo = Math.floor((i / n) * peaks.length);
    const hi = Math.max(lo + 1, Math.floor(((i + 1) / n) * peaks.length));
    let m = 0;
    for (let j = lo; j < hi && j < peaks.length; j++) m = Math.max(m, peaks[j]!);
    out[i] = m;
  }
  return out;
}

const SPEEDS = [1, 1.5, 2];

export function VoicePlayback({
  src,
  initialPeaks,
  initialDuration,
  compact = false,
}: {
  src: string;
  initialPeaks?: number[];
  initialDuration?: number;
  compact?: boolean;
}) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const barsRef = useRef<HTMLDivElement>(null);
  const [playing, setPlaying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [currentMs, setCurrentMs] = useState(0);
  const [durationMs, setDurationMs] = useState((initialDuration ?? 0) * 1000);
  const [rate, setRate] = useState(1);
  const [peaks, setPeaks] = useState<number[]>(initialPeaks && initialPeaks.length > 0 ? initialPeaks : []);

  const [needsDecode, setNeedsDecode] = useState(!(initialPeaks && initialPeaks.length > 0));

  useEffect(() => {
    if (!needsDecode) return;
    let cancel = false;
    decodePeaks(src, 120).then((r) => {
      if (cancel) return;
      if (r) {
        setPeaks(r.peaks);
        if (r.duration > 0 && durationMs === 0) setDurationMs(r.duration * 1000);
      }
      setNeedsDecode(false);
    });
    return () => { cancel = true; };
  }, [needsDecode, src, durationMs]);

  useEffect(() => {
    const a = audioRef.current;
    if (!a) return;
    const onLoaded = () => { if (Number.isFinite(a.duration) && a.duration > 0) setDurationMs(a.duration * 1000); };
    const onTime = () => setCurrentMs(a.currentTime * 1000);
    const onPlay = () => setPlaying(true);
    const onPause = () => setPlaying(false);
    const onEnd = () => { setPlaying(false); setCurrentMs(0); };
    a.addEventListener("loadedmetadata", onLoaded);
    a.addEventListener("timeupdate", onTime);
    a.addEventListener("play", onPlay);
    a.addEventListener("pause", onPause);
    a.addEventListener("ended", onEnd);
    return () => {
      a.pause();
      a.removeEventListener("loadedmetadata", onLoaded);
      a.removeEventListener("timeupdate", onTime);
      a.removeEventListener("play", onPlay);
      a.removeEventListener("pause", onPause);
      a.removeEventListener("ended", onEnd);
    };
  }, []);

  const toggle = () => {
    const a = audioRef.current;
    if (!a) return;
    if (a.paused) void a.play().catch(() => setError("Couldn't play this recording"));
    else a.pause();
  };

  const cycleRate = () => {
    const next = SPEEDS[(SPEEDS.indexOf(rate) + 1) % SPEEDS.length]!;
    setRate(next);
    if (audioRef.current) audioRef.current.playbackRate = next;
  };

  const seekTo = (frac: number) => {
    const a = audioRef.current;
    if (!a || !durationMs) return;
    a.currentTime = (frac * durationMs) / 1000;
    if (!playing) void a.play().catch(() => setError("Couldn't play this recording"));
  };

  const height = compact ? 22 : 28;
  // Bars flex to fill the row; downsample so they don't get razor-thin.
  const bars = useMemo(() => downsample(peaks.length > 0 ? peaks : new Array(48).fill(0.22), 56), [peaks]);
  const playPct = durationMs > 0 ? currentMs / durationMs : 0;

  return (
    <div className="flex items-center gap-2.5 max-w-full">
      <audio ref={audioRef} src={src} preload="metadata" onError={() => setError("This recording is missing or unreadable")} />
      {error && <span role="alert" className="text-xs text-destructive">{error}</span>}
      <button
        onClick={toggle}
        className="w-7 h-7 rounded-full flex items-center justify-center bg-foreground/10 hover:bg-foreground/20 text-foreground shrink-0 transition"
        title={playing ? "Pause" : "Play"}
        aria-label={playing ? "Pause" : "Play"}
      >
        {playing ? (
          <svg width="10" height="10" viewBox="0 0 10 10" fill="currentColor" aria-hidden><rect x="1.5" y="1" width="2.5" height="8" rx="0.4"/><rect x="6" y="1" width="2.5" height="8" rx="0.4"/></svg>
        ) : (
          <svg width="10" height="10" viewBox="0 0 10 10" fill="currentColor" aria-hidden><path d="M2 1.5 L9 5 L2 8.5 Z"/></svg>
        )}
      </button>

      <div
        ref={barsRef}
        className="flex items-center gap-[2px] flex-1 min-w-0 cursor-pointer select-none"
        style={{ height }}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          seekTo((e.clientX - r.left) / r.width);
        }}
      >
        {bars.map((p, i) => {
          const filled = i / bars.length <= playPct;
          const h = Math.max(2, p * height);
          return (
            <span
              key={i}
              className="flex-1"
              style={{
                minWidth: 1,
                height: h,
                background: filled ? "hsl(var(--foreground))" : "hsl(var(--foreground) / 0.25)",
                borderRadius: 1,
                transition: "background 80ms",
              }}
            />
          );
        })}
      </div>

      <span className="text-[11px] font-mono tabular text-muted-foreground shrink-0">
        {fmtClockMs(currentMs > 0 ? currentMs : durationMs)}
      </span>
      <button
        onClick={cycleRate}
        className="text-[11px] font-mono tabular text-muted-foreground hover:text-foreground shrink-0 px-1 rounded transition"
        title="Playback speed"
      >
        {rate}×
      </button>
    </div>
  );
}
