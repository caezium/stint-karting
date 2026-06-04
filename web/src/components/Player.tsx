import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from "react";
import { fmtTime } from "../lib/format";
import type { Comment } from "../lib/types";

export type PlayerHandle = {
  el: HTMLVideoElement | null;
  seek: (t: number) => void;
  setRate: (r: number) => void;
  toggle: () => void;
};

export type PlayerProps = {
  src: string | null;
  comments?: Comment[];
  onTimeUpdate?: (t: number) => void;
  onLoadedMetadata?: (durationSec: number) => void;
  onPlayStateChange?: (playing: boolean) => void;
  onError?: (msg: string) => void;
  onAddComment?: (atSec: number) => void;
};

/**
 * Flask-style player: video fills the canvas, controls live in a gradient
 * overlay along the bottom that fades in on hover or while paused. No
 * separate controls row underneath. Scrubber, time, play/pause, rate, and
 * add-comment all live in the overlay.
 */
export const Player = forwardRef<PlayerHandle, PlayerProps>(function Player(
  { src, comments = [], onTimeUpdate, onLoadedMetadata, onPlayStateChange, onError },
  ref,
) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const [t, setT] = useState(0);
  const [d, setD] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [rate, setRate] = useState(1);
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(1);
  const [fullscreen, setFullscreen] = useState(false);
  const [hoverPct, setHoverPct] = useState<number | null>(null);
  const [dragging, setDragging] = useState(false);

  useImperativeHandle(ref, () => ({
    get el() { return videoRef.current; },
    seek: (sec: number) => {
      const v = videoRef.current;
      if (!v) return;
      v.currentTime = Math.max(0, Math.min(v.duration || sec, sec));
    },
    setRate: (r: number) => {
      if (videoRef.current) { videoRef.current.playbackRate = r; setRate(r); }
    },
    toggle: () => {
      const v = videoRef.current;
      if (!v) return;
      if (v.paused) void v.play().catch(() => undefined);
      else v.pause();
    },
  }));

  const onLoaded = useCallback(() => {
    if (videoRef.current) {
      setD(videoRef.current.duration);
      onLoadedMetadata?.(videoRef.current.duration);
    }
  }, [onLoadedMetadata]);

  // Drive the scrubber from rAF *only while playing*. setT runs every frame so
  // the local scrubber is smooth; the parent callback (which re-renders the
  // whole editor — comments, telemetry charts) is throttled to ~10fps so
  // playback doesn't thrash the page.
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    let raf = 0;
    let frame = 0;
    const tick = () => {
      setT(v.currentTime);
      if (frame++ % 6 === 0) onTimeUpdate?.(v.currentTime);
      raf = requestAnimationFrame(tick);
    };
    const start = () => { if (!raf) { frame = 0; raf = requestAnimationFrame(tick); } };
    const stop = () => {
      if (raf) { cancelAnimationFrame(raf); raf = 0; }
      setT(v.currentTime);
      onTimeUpdate?.(v.currentTime);
    };
    const onSeek = () => { setT(v.currentTime); onTimeUpdate?.(v.currentTime); };
    v.addEventListener("play", start);
    v.addEventListener("pause", stop);
    v.addEventListener("seeked", onSeek);
    if (!v.paused) start();
    return () => {
      if (raf) cancelAnimationFrame(raf);
      v.removeEventListener("play", start);
      v.removeEventListener("pause", stop);
      v.removeEventListener("seeked", onSeek);
    };
  }, [onTimeUpdate]);

  const seekFromBar = (clientX: number) => {
    const bar = barRef.current;
    const v = videoRef.current;
    if (!bar || !v || !d) return;
    const r = bar.getBoundingClientRect();
    const p = Math.min(1, Math.max(0, (clientX - r.left) / r.width));
    v.currentTime = p * d;
  };

  useEffect(() => {
    if (!dragging) return;
    const m = (e: MouseEvent) => seekFromBar(e.clientX);
    const u = () => setDragging(false);
    window.addEventListener("mousemove", m);
    window.addEventListener("mouseup", u);
    return () => {
      window.removeEventListener("mousemove", m);
      window.removeEventListener("mouseup", u);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dragging, d]);

  const pct = d > 0 ? (t / d) * 100 : 0;
  // Top-level, unresolved, timestamped comments get pins on the scrubber.
  const pins = comments.filter((c) => !c.parentCommentId && c.t !== null && !c.resolved);

  const cycleRate = () => {
    const order = [1, 1.5, 2, 0.5];
    const next = order[(order.indexOf(rate) + 1) % order.length]!;
    if (videoRef.current) videoRef.current.playbackRate = next;
    setRate(next);
  };

  const skip = (delta: number) => {
    const v = videoRef.current;
    if (!v || !d) return;
    v.currentTime = Math.max(0, Math.min(d, v.currentTime + delta));
  };

  const toggleMute = () => {
    const v = videoRef.current;
    if (!v) return;
    v.muted = !v.muted;
    setMuted(v.muted);
    // Un-muting at zero volume should bump to something audible.
    if (!v.muted && v.volume === 0) { v.volume = 1; setVolume(1); }
  };

  const setVol = (val: number) => {
    const v = videoRef.current;
    if (!v) return;
    const clamped = Math.max(0, Math.min(1, val));
    v.volume = clamped;
    v.muted = clamped === 0;
    setVolume(clamped);
    setMuted(clamped === 0);
  };

  const effectiveVolume = muted ? 0 : volume;

  const toggleFullscreen = () => {
    const el = wrapperRef.current;
    if (!el) return;
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    else void el.requestFullscreen().catch(() => undefined);
  };

  useEffect(() => {
    const onFs = () => setFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", onFs);
    return () => document.removeEventListener("fullscreenchange", onFs);
  }, []);

  // Overlay is visible when: paused, hovering the player, or dragging the scrubber.
  const [hoveringPlayer, setHoveringPlayer] = useState(false);
  const overlayVisible = !playing || hoveringPlayer || dragging || hoverPct !== null;

  return (
    <div
      ref={wrapperRef}
      className="relative h-full w-full bg-black overflow-hidden group"
      onMouseEnter={() => setHoveringPlayer(true)}
      onMouseLeave={() => setHoveringPlayer(false)}
    >
      {/* Always-visible marker strip — sits at the bottom edge of the player,
       * shows where comments are pinned even when the gradient overlay is
       * hidden. Above the gradient layer (z-40) so it's visible at all times,
       * but pointer-events:none so it doesn't intercept clicks on the player. */}
      {src && d > 0 && pins.length > 0 && (
        <div className="pointer-events-none absolute left-0 right-0 bottom-0 z-40 h-1.5">
          {pins.map((c) => {
            const left = Math.min(100, Math.max(0, ((c.t ?? 0) / d) * 100));
            return (
              <span
                key={c.id}
                title={`${fmtTime(c.t)} — ${c.body.slice(0, 80)}`}
                className="absolute top-0 bottom-0 w-[3px] bg-success rounded-sm shadow-[0_0_0_1px_rgba(0,0,0,0.7)]"
                style={{ left: `calc(${left}% - 1.5px)` }}
              />
            );
          })}
        </div>
      )}

      {src ? (
        <video
          ref={videoRef}
          src={src}
          playsInline
          preload="auto"
          onLoadedMetadata={onLoaded}
          onPlay={() => { setPlaying(true); onPlayStateChange?.(true); }}
          onPause={() => { setPlaying(false); onPlayStateChange?.(false); }}
          onError={() => onError?.("Couldn't load this video.")}
          onClick={() => {
            const v = videoRef.current; if (!v) return;
            if (v.paused) void v.play().catch(() => undefined); else v.pause();
          }}
          className="block w-full h-full object-contain bg-black cursor-pointer"
        />
      ) : (
        <div className="absolute inset-0 flex items-center justify-center text-muted-foreground text-sm">
          No video yet
        </div>
      )}

      {/* Bottom gradient overlay with controls */}
      <div
        className={`absolute left-0 right-0 bottom-0 z-30 pt-16 pb-2 px-3 bg-gradient-to-t from-black/70 via-black/35 to-transparent transition-[opacity,transform] duration-150 ease-out ${
          overlayVisible ? "opacity-100 translate-y-0" : "opacity-0 translate-y-1 pointer-events-none"
        }`}
      >
        <div className="flex flex-col gap-1">
          {/* Scrubber row */}
          <div className="w-full flex items-center px-1">
            <div
              ref={barRef}
              className="relative w-full cursor-pointer group/pb h-3"
              onMouseDown={(e) => { setDragging(true); seekFromBar(e.clientX); }}
              onMouseMove={(e) => {
                const r = e.currentTarget.getBoundingClientRect();
                setHoverPct((e.clientX - r.left) / r.width);
              }}
              onMouseLeave={() => setHoverPct(null)}
            >
              {/* Track background */}
              <div className="absolute top-1/2 -translate-y-1/2 left-0 right-0 h-1 rounded-full bg-white/15 group-hover/pb:h-1.5 transition-[height] duration-150" />
              {/* Filled progress (bluey-white gradient). NB: only height is
               * transitioned — width updates every frame, so transitioning it
               * makes the fill rubber-band behind the playhead. */}
              <div
                className="absolute top-1/2 -translate-y-1/2 left-0 h-1 rounded-full bluey-white-gradient group-hover/pb:h-1.5 transition-[height] duration-150"
                style={{ width: `${pct}%` }}
              />
              {/* Hover tooltip */}
              {hoverPct !== null && d > 0 && (
                <div
                  className="absolute -top-7 px-1.5 py-0.5 rounded-md text-[10px] font-mono tabular bg-secondary text-foreground pointer-events-none -translate-x-1/2 border border-border"
                  style={{ left: `${hoverPct * 100}%` }}
                >
                  {fmtTime(hoverPct * d)}
                </div>
              )}
              {/* Pins */}
              {pins.map((c) => {
                if (d <= 0) return null;
                const left = Math.min(100, Math.max(0, ((c.t ?? 0) / d) * 100));
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      if (videoRef.current) videoRef.current.currentTime = c.t ?? 0;
                    }}
                    title={`${fmtTime(c.t)} — ${c.body.slice(0, 80)}`}
                    className="absolute top-1/2 -translate-y-1/2 w-2 h-2 rounded-full bg-success hover:scale-150 transition-transform ring-2 ring-black/40"
                    style={{ left: `calc(${left}% - 4px)` }}
                  />
                );
              })}
            </div>
          </div>
          {/* Buttons row */}
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1">
              <button
                className="icon-btn"
                title="Play / pause (space)"
                onClick={() => {
                  const v = videoRef.current; if (!v) return;
                  if (v.paused) void v.play().catch(() => undefined); else v.pause();
                }}
              >
                {playing ? (
                  <svg width="14" height="14" viewBox="0 0 14 14" fill="currentColor"><rect x="3" y="2" width="2.5" height="10" rx="0.5"/><rect x="8.5" y="2" width="2.5" height="10" rx="0.5"/></svg>
                ) : (
                  <svg width="14" height="14" viewBox="0 0 14 14" fill="currentColor"><path d="M3 2 L12 7 L3 12 Z"/></svg>
                )}
              </button>
              <span className="font-mono text-[13px] tabular select-none whitespace-nowrap flex items-center px-1.5">
                <span className="text-foreground">{fmtTime(t)}</span>
                <span className="text-muted-foreground mx-1.5">/</span>
                <span className="text-muted-foreground">{fmtTime(d)}</span>
              </span>
              <button onClick={() => skip(-5)} className="icon-btn" title="Back 5s (←)" aria-label="Back 5 seconds">
                <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M8 3.5A4.5 4.5 0 1 1 3.6 9" /><path d="M8 1.8 5.6 3.5 8 5.2" />
                  <text x="8" y="10.6" textAnchor="middle" fontSize="5.5" fill="currentColor" stroke="none" fontFamily="ui-sans-serif, system-ui">5</text>
                </svg>
              </button>
              <button onClick={() => skip(5)} className="icon-btn" title="Forward 5s (→)" aria-label="Forward 5 seconds">
                <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M8 3.5A4.5 4.5 0 1 0 12.4 9" /><path d="M8 1.8 10.4 3.5 8 5.2" />
                  <text x="8" y="10.6" textAnchor="middle" fontSize="5.5" fill="currentColor" stroke="none" fontFamily="ui-sans-serif, system-ui">5</text>
                </svg>
              </button>
            </div>
            <div className="flex items-center gap-1">
              <button
                onClick={cycleRate}
                title="Playback speed"
                className="font-mono text-[12px] px-2.5 h-8 flex items-center hover:bg-white/10 text-muted-foreground hover:text-foreground rounded-full transition-colors"
              >
                <span>{rate}×</span>
              </button>
              {/* Volume: icon + slider that expands on hover (flask) */}
              <div className="flex items-center group/vol">
                <button onClick={toggleMute} className="icon-btn" title={effectiveVolume === 0 ? "Unmute" : "Mute"} aria-label={effectiveVolume === 0 ? "Unmute" : "Mute"}>
                  {effectiveVolume === 0 ? (
                    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M2.5 6v4h2l3 2.5v-9L4.5 6h-2z"/><path d="M11 6.5l3 3M14 6.5l-3 3"/>
                    </svg>
                  ) : effectiveVolume < 0.5 ? (
                    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M2.5 6v4h2l3 2.5v-9L4.5 6h-2z"/><path d="M10.5 5.5a3.5 3.5 0 0 1 0 5"/>
                    </svg>
                  ) : (
                    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M2.5 6v4h2l3 2.5v-9L4.5 6h-2z"/><path d="M10.5 5.5a3.5 3.5 0 0 1 0 5M12.5 3.5a6 6 0 0 1 0 9"/>
                    </svg>
                  )}
                </button>
                <div className="overflow-hidden w-0 group-hover/vol:w-[68px] focus-within:w-[68px] transition-[width] duration-200 ease-out flex items-center">
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.02}
                    value={effectiveVolume}
                    onChange={(e) => setVol(parseFloat(e.target.value))}
                    className="vol-slider w-14 mx-1.5"
                    style={{ ["--vol" as string]: `${effectiveVolume * 100}%` }}
                    title="Volume"
                    aria-label="Volume"
                  />
                </div>
              </div>
              <button onClick={toggleFullscreen} className="icon-btn" title="Fullscreen" aria-label="Fullscreen">
                {fullscreen ? (
                  <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M6 2v2.5A1.5 1.5 0 0 1 4.5 6H2M14 6h-2.5A1.5 1.5 0 0 1 10 4.5V2M10 14v-2.5a1.5 1.5 0 0 1 1.5-1.5H14M2 10h2.5A1.5 1.5 0 0 1 6 11.5V14"/>
                  </svg>
                ) : (
                  <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M2 5.5V3a1 1 0 0 1 1-1h2.5M14 5.5V3a1 1 0 0 0-1-1h-2.5M2 10.5V13a1 1 0 0 0 1 1h2.5M14 10.5V13a1 1 0 0 1-1 1h-2.5"/>
                  </svg>
                )}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
});
