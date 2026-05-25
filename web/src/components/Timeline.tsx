import { useEffect, useRef, useState } from "react";
import type { Comment } from "../lib/types";
import { fmtTime } from "../lib/format";

export function Timeline({
  duration,
  currentTime,
  comments,
  onSeek,
}: {
  duration: number;
  currentTime: number;
  comments: Comment[];
  onSeek: (t: number) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [hoverX, setHoverX] = useState<number | null>(null);
  const [dragging, setDragging] = useState(false);
  const pct = duration > 0 ? Math.min(1, Math.max(0, currentTime / duration)) : 0;
  const hoverPct = hoverX !== null && ref.current ? hoverX / ref.current.clientWidth : null;
  const hoverT = hoverPct !== null ? hoverPct * duration : null;

  const seek = (clientX: number) => {
    const el = ref.current;
    if (!el || duration <= 0) return;
    const r = el.getBoundingClientRect();
    onSeek(Math.min(1, Math.max(0, (clientX - r.left) / r.width)) * duration);
  };

  useEffect(() => {
    if (!dragging) return;
    const m = (e: MouseEvent) => seek(e.clientX);
    const u = () => setDragging(false);
    window.addEventListener("mousemove", m);
    window.addEventListener("mouseup", u);
    return () => {
      window.removeEventListener("mousemove", m);
      window.removeEventListener("mouseup", u);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dragging]);

  // Only top-level, timestamped, unresolved comments get pins
  const pins = comments.filter(
    (c) => !c.parentCommentId && c.t !== null && !c.resolved,
  );

  return (
    <div className="px-4 h-10 select-none bg-cream">
      <div
        ref={ref}
        className="relative h-10 cursor-pointer group"
        onMouseDown={(e) => {
          setDragging(true);
          seek(e.clientX);
        }}
        onMouseMove={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          setHoverX(e.clientX - r.left);
        }}
        onMouseLeave={() => setHoverX(null)}
      >
        {/* Track — thin pill */}
        <div className="absolute left-0 right-0 top-1/2 -translate-y-1/2 h-[3px] rounded-full bg-white/8" />
        {/* Filled portion */}
        <div
          className="absolute left-0 top-1/2 -translate-y-1/2 h-[3px] rounded-full bg-ink"
          style={{ width: `${pct * 100}%` }}
        />

        {/* Hover preview line */}
        {hoverX !== null && (
          <div
            className="absolute top-1 bottom-1 w-px bg-white/15 pointer-events-none"
            style={{ left: hoverX }}
          />
        )}
        {hoverT !== null && (
          <div
            className="absolute -top-6 px-1.5 py-0.5 rounded-md text-[10px] font-mono tabular bg-cream-strong text-ink-soft pointer-events-none -translate-x-1/2 border border-rule shadow-lg"
            style={{ left: hoverX! }}
          >
            {fmtTime(hoverT)}
          </div>
        )}

        {/* Comment pins — small dots */}
        {pins.map((c) => {
          if (duration <= 0) return null;
          const left = Math.min(100, Math.max(0, ((c.t ?? 0) / duration) * 100));
          return (
            <button
              key={c.id}
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onSeek(c.t ?? 0);
              }}
              title={`${fmtTime(c.t)} — ${c.body.slice(0, 80)}`}
              className="absolute top-1/2 -translate-y-1/2 w-2 h-2 rounded-full bg-soft-green hover:scale-150 transition-transform ring-2 ring-cream"
              style={{ left: `calc(${left}% - 4px)` }}
            />
          );
        })}

        {/* Playhead — slim vertical */}
        <div
          className="absolute top-1 bottom-1 w-[2px] rounded-full bg-ink pointer-events-none"
          style={{ left: `calc(${pct * 100}% - 1px)` }}
        />
      </div>
    </div>
  );
}
