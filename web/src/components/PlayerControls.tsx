import { fmtTime } from "../lib/format";

export function PlayerControls({
  currentTime,
  duration,
  playing,
  rate,
  onPlayPause,
  onStep,
  onRate,
  onAddComment,
  canComment,
}: {
  currentTime: number;
  duration: number;
  playing: boolean;
  rate: number;
  onPlayPause: () => void;
  onStep: (frames: number) => void;
  onRate: (r: number) => void;
  onAddComment: () => void;
  canComment: boolean;
}) {
  return (
    <div className="flex items-center justify-between gap-3 px-4 py-2.5 border-b border-rule bg-cream">
      <div className="flex items-center gap-1">
        <button
          onClick={() => onStep(-1)}
          className="w-8 h-8 rounded-full text-ink-soft hover:bg-cream-strong hover:text-ink transition flex items-center justify-center"
          title="Frame back (←)"
        >
          <span aria-hidden>⟨</span>
        </button>
        <button
          onClick={onPlayPause}
          className="w-9 h-9 rounded-full bg-ink text-cream hover:bg-ink-soft transition flex items-center justify-center text-sm"
          title="Play / pause (Space)"
        >
          {playing ? <span aria-hidden>❚❚</span> : <span aria-hidden>▶</span>}
        </button>
        <button
          onClick={() => onStep(1)}
          className="w-8 h-8 rounded-full text-ink-soft hover:bg-cream-strong hover:text-ink transition flex items-center justify-center"
          title="Frame forward (→)"
        >
          <span aria-hidden>⟩</span>
        </button>
        <span className="ml-3 font-mono tabular text-xs">
          <span className="text-ink">{fmtTime(currentTime)}</span>
          <span className="text-mute"> / {fmtTime(duration)}</span>
        </span>
      </div>
      <div className="flex items-center gap-1">
        {/* Speed pills — hidden by default, revealed on hover of the group container */}
        <div className="group flex items-center gap-1">
          {[0.25, 0.5, 1, 1.5, 2].map((r) => (
            <button
              key={r}
              onClick={() => onRate(r)}
              className={`text-[11px] tabular px-2 py-1 rounded-full transition ${
                rate === r
                  ? "bg-cream-strong text-ink"
                  : "text-mute hover:text-ink-soft"
              }`}
            >
              {r}×
            </button>
          ))}
        </div>
        {canComment && (
          <button
            onClick={onAddComment}
            className="brut-btn ml-2 !text-xs"
            title="New comment (N)"
          >
            + Comment
          </button>
        )}
      </div>
    </div>
  );
}
