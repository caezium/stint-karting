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
  { src, comments = [], onTimeUpdate, onLoadedMetadata, onPlayStateChange, onError, onAddComment },
  ref,
) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const [t, setT] = useState(0);
  const [d, setD] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [rate, setRate] = useState(1);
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

  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    let raf = 0;
    const loop = () => {
      setT(v.currentTime);
      onTimeUpdate?.(v.currentTime);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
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

  // Overlay is visible when: paused, hovering the player, or dragging the scrubber.
  const [hoveringPlayer, setHoveringPlayer] = useState(false);
  const overlayVisible = !playing || hoveringPlayer || dragging || hoverPct !== null;

  return (
    <div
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
              <div className="absolute top-1/2 -translate-y-1/2 left-0 right-0 h-1 rounded-full bg-white/15 group-hover/pb:h-1.5 transition-all duration-150" />
              {/* Filled progress (bluey-white gradient) */}
              <div
                className="absolute top-1/2 -translate-y-1/2 left-0 h-1 rounded-full bluey-white-gradient group-hover/pb:h-1.5 transition-all duration-150"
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
              <button
                className="flex items-center px-2.5 h-8 rounded-full hover:bg-white/10 transition-colors text-muted-foreground"
                title="Time"
              >
                <span className="font-mono text-[13px] tabular select-none whitespace-nowrap flex items-center">
                  <span className="text-foreground flex items-center">{fmtTime(t)}</span>
                  <span className="text-muted-foreground mx-2">/</span>
                  <span className="text-muted-foreground flex items-center">{fmtTime(d)}</span>
                </span>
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
              {onAddComment && (
                <button
                  onClick={() => onAddComment(t)}
                  className="icon-btn"
                  title="New comment (N)"
                  aria-label="Add comment"
                >
                  <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
                    <path d="M2 4 a2 2 0 0 1 2-2 h6 a2 2 0 0 1 2 2 v4 a2 2 0 0 1 -2 2 h-3 l-3 2 v-2 h0 a2 2 0 0 1 -2 -2 z"/>
                  </svg>
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
});
