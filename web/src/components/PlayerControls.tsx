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
    <div className="flex items-center justify-between gap-3 px-3 py-2 border-b-2 border-ink bg-cream">
      <div className="flex items-center gap-1">
        <button
          onClick={() => onStep(-1)}
          className="brut-btn-ghost w-9 h-9 !p-0 text-base"
          title="Frame back (←)"
        >⟨</button>
        <button
          onClick={onPlayPause}
          className="brut-btn w-9 h-9 !p-0"
          title="Play / pause (Space)"
        >
          {playing ? "❚❚" : "▶"}
        </button>
        <button
          onClick={() => onStep(1)}
          className="brut-btn-ghost w-9 h-9 !p-0 text-base"
          title="Frame forward (→)"
        >⟩</button>
        <span className="ml-3 font-mono tabular text-sm">
          <span className="text-ink">{fmtTime(currentTime)}</span>
          <span className="text-mute"> / {fmtTime(duration)}</span>
        </span>
      </div>
      <div className="flex items-center gap-1">
        {[0.25, 0.5, 1, 1.5, 2].map((r) => (
          <button
            key={r}
            onClick={() => onRate(r)}
            className={`text-[11px] font-mono tabular px-2 py-1.5 border-2 ${
              rate === r ? "bg-ink text-cream border-ink" : "bg-cream text-ink border-ink hover:bg-cream-soft"
            }`}
          >{r}×</button>
        ))}
        {canComment && (
          <button onClick={onAddComment} className="brut-btn ml-2" title="New comment (N)">
            + COMMENT
          </button>
        )}
      </div>
    </div>
  );
}
