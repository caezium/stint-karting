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
    <div className="px-3 h-10 select-none border-b-2 border-ink bg-cream">
      <div
        ref={ref}
        className="relative h-10 cursor-pointer"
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
        {/* Track */}
        <div className="absolute left-0 right-0 top-1/2 -translate-y-1/2 h-[3px] bg-ink" />
        <div className="absolute left-0 top-1/2 -translate-y-1/2 h-[3px] bg-forest" style={{ width: `${pct * 100}%` }} />

        {/* Hover line */}
        {hoverX !== null && (
          <div className="absolute top-0 bottom-0 w-px bg-ink pointer-events-none" style={{ left: hoverX }} />
        )}
        {hoverT !== null && (
          <div
            className="absolute -top-6 px-1.5 py-0.5 text-[10px] font-mono tabular bg-ink text-cream pointer-events-none -translate-x-1/2"
            style={{ left: hoverX! }}
          >
            {fmtTime(hoverT)}
          </div>
        )}

        {/* Comment pins */}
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
              className="absolute top-1/2 -translate-y-1/2 w-3 h-3 border-2 border-ink bg-soft-green hover:bg-forest"
              style={{ left: `calc(${left}% - 6px)` }}
            />
          );
        })}

        {/* Playhead */}
        <div
          className="absolute top-0 bottom-0 w-[2px] bg-ink pointer-events-none"
          style={{ left: `${pct * 100}%` }}
        />
      </div>
    </div>
  );
}
