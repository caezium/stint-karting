import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef } from "react";

export type PlayerHandle = {
  el: HTMLVideoElement | null;
  seek: (t: number) => void;
  setRate: (r: number) => void;
  toggle: () => void;
};

export type PlayerProps = {
  src: string | null;
  onTimeUpdate?: (t: number) => void;
  onLoadedMetadata?: (durationSec: number) => void;
  onPlayStateChange?: (playing: boolean) => void;
  onError?: (msg: string) => void;
};

export const Player = forwardRef<PlayerHandle, PlayerProps>(function Player(
  { src, onTimeUpdate, onLoadedMetadata, onPlayStateChange, onError },
  ref,
) {
  const videoRef = useRef<HTMLVideoElement>(null);

  useImperativeHandle(ref, () => ({
    get el() { return videoRef.current; },
    seek: (t: number) => {
      const v = videoRef.current;
      if (!v) return;
      v.currentTime = Math.max(0, Math.min(v.duration || t, t));
    },
    setRate: (r: number) => {
      if (videoRef.current) videoRef.current.playbackRate = r;
    },
    toggle: () => {
      const v = videoRef.current;
      if (!v) return;
      if (v.paused) void v.play().catch(() => undefined);
      else v.pause();
    },
  }));

  const onLoaded = useCallback(() => {
    if (videoRef.current) onLoadedMetadata?.(videoRef.current.duration);
  }, [onLoadedMetadata]);

  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    let raf = 0;
    const loop = () => {
      onTimeUpdate?.(v.currentTime);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [onTimeUpdate]);

  return (
    <div className="relative bg-ink h-full w-full overflow-hidden border-b-2 border-ink">
      {src ? (
        <video
          ref={videoRef}
          src={src}
          playsInline
          preload="auto"
          onLoadedMetadata={onLoaded}
          onPlay={() => onPlayStateChange?.(true)}
          onPause={() => onPlayStateChange?.(false)}
          onError={() => onError?.("Couldn't load this video.")}
          className="block w-full h-full object-contain bg-ink"
        />
      ) : (
        <div className="absolute inset-0 flex items-center justify-center text-mute text-sm font-mono">
          NO VIDEO YET
        </div>
      )}
    </div>
  );
});
