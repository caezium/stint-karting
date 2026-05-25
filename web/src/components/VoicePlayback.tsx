import { useEffect, useMemo, useRef, useState } from "react";
import { decodePeaks, fmtClockMs } from "../lib/audio";

/**
 * Inline voice-note playback widget shown inside a CommentItem when the
 * comment has audio. Renders:
 *   ▶ [▁▂▆█▆▂▁ waveform bars] 0:14
 *
 * Visual model: vertical bar chart, height proportional to per-bucket peak,
 * filled bars under the playhead get the foreground color, future bars are
 * muted. Clicking on a bar seeks to that fraction of the audio.
 */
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
  const [currentMs, setCurrentMs] = useState(0);
  const [durationMs, setDurationMs] = useState((initialDuration ?? 0) * 1000);
  const [peaks, setPeaks] = useState<number[]>(initialPeaks && initialPeaks.length > 0 ? initialPeaks : []);

  // If we didn't get peaks from the server, decode lazily in the background.
  // This only runs when the user first hovers/plays — keeps the list fast.
  const [needsDecode, setNeedsDecode] = useState(
    !(initialPeaks && initialPeaks.length > 0),
  );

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

  // Pull duration from <audio> as soon as metadata is available
  useEffect(() => {
    const a = audioRef.current;
    if (!a) return;
    const onLoaded = () => {
      if (Number.isFinite(a.duration) && a.duration > 0) {
        setDurationMs(a.duration * 1000);
      }
    };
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
    if (a.paused) void a.play().catch(() => undefined);
    else a.pause();
  };

  const seekTo = (frac: number) => {
    const a = audioRef.current;
    if (!a || !durationMs) return;
    a.currentTime = (frac * durationMs) / 1000;
    if (!playing) void a.play().catch(() => undefined);
  };

  // Substitute peaks if none yet so we still render bars while decoding.
  const renderPeaks = useMemo(() => {
    if (peaks.length > 0) return peaks;
    return new Array(60).fill(0.25);
  }, [peaks]);

  const playPct = durationMs > 0 ? currentMs / durationMs : 0;

  const height = compact ? 24 : 32;
  const barW = compact ? 2 : 3;
  const barGap = compact ? 1 : 2;

  return (
    <div className="flex items-center gap-2.5 group/voice">
      <audio ref={audioRef} src={src} preload="metadata" />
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
        className="flex items-center cursor-pointer select-none"
        style={{ height, gap: barGap }}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          seekTo((e.clientX - r.left) / r.width);
        }}
      >
        {renderPeaks.map((p, i) => {
          const filled = i / renderPeaks.length <= playPct;
          const h = Math.max(2, p * height);
          return (
            <span
              key={i}
              style={{
                width: barW,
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
    </div>
  );
}
