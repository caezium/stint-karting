import { useMemo, useState } from "react";
import { fmtClock, fmtLapTime, fmtDelta } from "../lib/format";
import type { Chapter } from "../lib/types";
import type { VideoLap } from "../lib/laps";
import { lapIndexAt } from "../lib/laps";

/**
 * Laps + chapters, LapInsight's markers panel in stint's clothes.
 *
 * The lap row is the thing racers actually read, so it stays dense and
 * monospaced: number, lap time, and the video timestamp it starts at. The best
 * lap goes green, the lap you're currently inside gets the fill highlight, and
 * an incomplete lap shows "--" rather than a made-up number.
 */

type Props = {
  laps: VideoLap[];
  chapters: Chapter[];
  currentTime: number;
  isOwner: boolean;
  /** Which lap is the comparison reference in the data panel, if any. */
  referenceLapId: string | null;
  hasTelemetry: boolean;
  onSeek: (videoT: number) => void;
  onSetReference: (lapId: string | null) => void;
  onMarkLap: () => void;
  onDeleteLap: (lapId: string) => void;
  onDetectLaps: () => void;
  onClearLaps: () => void;
  onAddChapter: () => void;
  onDeleteChapter: (id: string) => void;
};

export function LapsPanel({
  laps,
  chapters,
  currentTime,
  isOwner,
  referenceLapId,
  hasTelemetry,
  onSeek,
  onSetReference,
  onMarkLap,
  onDeleteLap,
  onDetectLaps,
  onClearLaps,
  onAddChapter,
  onDeleteChapter,
}: Props) {
  const activeIdx = useMemo(() => lapIndexAt(laps, currentTime), [laps, currentTime]);
  // Read best off the flag rather than recomputing, so the panel and the
  // markers can't disagree about which lap won.
  const bestTime = useMemo(() => laps.find((l) => l.isBest)?.lapTime ?? null, [laps]);

  const completed = laps.filter((l) => l.lapTime !== null && !l.isOutLap).length;

  return (
    <div className="flex flex-col min-h-0 h-full">
      {/* Header */}
      <div className="shrink-0 px-3.5 pt-3 pb-2">
        <div className="flex items-baseline justify-between gap-2">
          <div className="serif-italic text-[22px] leading-none text-foreground">Laps</div>
          <div className="text-[11px] text-muted-foreground font-mono tabular">
            {completed > 0 ? `${completed} timed` : "none yet"}
          </div>
        </div>
        {bestTime !== null && (
          <div className="mt-1.5 flex items-center gap-1.5 text-[11px]">
            <span className="text-muted-foreground">Best</span>
            <span className="font-mono tabular text-success">{fmtLapTime(bestTime)}</span>
          </div>
        )}
      </div>

      {/* Lap rows */}
      <div className="flex-1 min-h-0 overflow-y-auto px-1.5">
        {laps.length === 0 ? (
          <div className="px-2 py-6 text-center">
            <div className="text-[12px] text-muted-foreground">No laps yet.</div>
            <div className="text-[11px] text-muted-foreground/70 mt-1 leading-relaxed">
              {hasTelemetry
                ? "Pull them from the logger, or press L each time you cross the line."
                : "Press L each time you cross the line, or attach telemetry with a lap counter."}
            </div>
          </div>
        ) : (
          <div className="space-y-px pb-2">
            {laps.map((lap, i) => {
              const active = i === activeIdx;
              const isRef = lap.id === referenceLapId;
              // Gap to the best lap. Meaningless for the out lap, which was
              // never timed from a line crossing.
              const delta =
                !lap.isOutLap && !lap.isSuspicious && bestTime !== null && lap.lapTime !== null && lap.lapTime !== bestTime
                  ? lap.lapTime - bestTime
                  : null;
              return (
                <div
                  key={lap.id}
                  onClick={() => onSeek(lap.startT)}
                  className={`group relative flex items-center gap-2 px-2 py-1.5 rounded-md cursor-pointer transition-colors ${
                    active ? "bg-foreground/[0.10]" : "hover:bg-foreground/[0.05]"
                  }`}
                  title={`Jump to lap ${lap.lapNumber}`}
                >
                  {/* Active bar */}
                  <span
                    className={`absolute left-0 top-1 bottom-1 w-[2px] rounded-full transition-opacity ${
                      active ? "bg-foreground opacity-100" : "opacity-0"
                    }`}
                  />
                  <span className="text-[12px] text-muted-foreground w-[42px] shrink-0">
                    Lap {lap.lapNumber}
                  </span>
                  <span
                    className={`text-[13px] font-mono tabular shrink-0 ${
                      lap.lapTime === null || lap.isOutLap || lap.isSuspicious
                        ? "text-muted-foreground/60"
                        : lap.isBest
                          ? "text-success"
                          : "text-foreground"
                    }`}
                  >
                    {fmtLapTime(lap.lapTime)}
                  </span>
                  {delta !== null && (
                    <span className="text-[10px] font-mono tabular text-muted-foreground/70 shrink-0">
                      {fmtDelta(delta)}
                    </span>
                  )}
                  <span className="ml-auto flex items-center gap-1 shrink-0">
                    {lap.isOutLap && (
                      <span
                        className="text-[9px] uppercase tracking-wide text-muted-foreground/60"
                        title="Logging began mid-lap, so this isn't a timed lap"
                      >
                        out
                      </span>
                    )}
                    {lap.isSuspicious && (
                      <span
                        className="text-[9px] uppercase tracking-wide text-warning/80"
                        title="Far quicker than your median lap — almost certainly a lap-beacon misfire, so it's excluded from the best lap"
                      >
                        ?
                      </span>
                    )}
                    {lap.source === "manual" && (
                      <span
                        className="text-[9px] uppercase tracking-wide text-muted-foreground/60"
                        title="Marked by hand"
                      >
                        man
                      </span>
                    )}
                    <span className="text-[11px] font-mono tabular text-muted-foreground/70">
                      @{fmtClock(lap.startT)}
                    </span>
                    {/* Reference-lap toggle — drives the comparison overlay in the data panel */}
                    {lap.lapTime !== null && !lap.isOutLap && !lap.isSuspicious && (
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          onSetReference(isRef ? null : lap.id);
                        }}
                        className={`w-4 h-4 flex items-center justify-center rounded transition ${
                          isRef
                            ? "text-[#60a5fa] opacity-100"
                            : "text-muted-foreground opacity-0 group-hover:opacity-100 hover:text-foreground"
                        }`}
                        title={isRef ? "Stop comparing against this lap" : "Compare against this lap"}
                      >
                        <svg width="11" height="11" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
                          <path d="M2 8.5 4.5 4l2.5 3L10 2.5" />
                        </svg>
                      </button>
                    )}
                    {isOwner && (
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          onDeleteLap(lap.id);
                        }}
                        className="w-4 h-4 flex items-center justify-center rounded text-muted-foreground opacity-0 group-hover:opacity-100 hover:text-destructive transition"
                        title="Delete this lap boundary (merges into the lap before)"
                      >
                        ✕
                      </button>
                    )}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Chapters */}
      <ChaptersSection
        chapters={chapters}
        currentTime={currentTime}
        isOwner={isOwner}
        onSeek={onSeek}
        onAdd={onAddChapter}
        onDelete={onDeleteChapter}
      />

      {/* Owner actions */}
      {isOwner && (
        <div className="shrink-0 px-3 py-2.5 border-t border-foreground/8 flex items-center gap-1.5 flex-wrap">
          <button onClick={onMarkLap} className="pill-ghost !py-1 !px-2.5 !text-[11px]" title="Mark a lap boundary here (L)">
            Mark lap
            <kbd className="ml-1.5 text-[9px] opacity-50">L</kbd>
          </button>
          {hasTelemetry && (
            <button
              onClick={onDetectLaps}
              className="pill-ghost !py-1 !px-2.5 !text-[11px]"
              title="Re-derive laps from the telemetry lap counter"
            >
              From logger
            </button>
          )}
          {laps.length > 0 && (
            <button
              onClick={onClearLaps}
              className="text-[11px] text-muted-foreground hover:text-destructive transition ml-auto"
              title="Delete every lap"
            >
              Clear
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function ChaptersSection({
  chapters,
  currentTime,
  isOwner,
  onSeek,
  onAdd,
  onDelete,
}: {
  chapters: Chapter[];
  currentTime: number;
  isOwner: boolean;
  onSeek: (t: number) => void;
  onAdd: () => void;
  onDelete: (id: string) => void;
}) {
  const [open, setOpen] = useState(true);
  return (
    <div className="shrink-0 border-t border-foreground/8">
      <div className="flex items-center gap-1.5 px-3 h-8">
        <button
          onClick={() => setOpen((v) => !v)}
          className="text-[11px] uppercase tracking-wide text-muted-foreground hover:text-foreground transition flex items-center gap-1.5"
        >
          <svg
            width="9"
            height="9"
            viewBox="0 0 11 11"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
            className={`transition-transform ${open ? "" : "-rotate-90"}`}
          >
            <path d="M2 4 L5.5 7.5 L9 4" />
          </svg>
          Chapters
        </button>
        {chapters.length > 0 && (
          <span className="text-[10px] font-mono tabular text-muted-foreground/60">{chapters.length}</span>
        )}
        {isOwner && (
          <button
            onClick={onAdd}
            className="ml-auto text-[11px] text-muted-foreground hover:text-foreground transition"
            title="Name a range starting here"
          >
            + Add
          </button>
        )}
      </div>
      {open && (
        <div className="px-1.5 pb-2 max-h-[26vh] overflow-y-auto">
          {chapters.length === 0 ? (
            <div className="px-2 pb-1 text-[11px] text-muted-foreground/60">
              Name a stretch of the session — "Race start", "Cooldown".
            </div>
          ) : (
            <div className="space-y-px">
              {chapters.map((ch) => {
                const active = currentTime >= ch.startT && currentTime < ch.endT;
                return (
                  <div
                    key={ch.id}
                    onClick={() => onSeek(ch.startT)}
                    className={`group flex items-center gap-2 px-2 py-1.5 rounded-md cursor-pointer transition-colors ${
                      active ? "bg-foreground/[0.10]" : "hover:bg-foreground/[0.05]"
                    }`}
                    title={`Jump to "${ch.title}"`}
                  >
                    <span className="w-1 h-3.5 rounded-full bg-[#c084fc]/70 shrink-0" />
                    <span className="text-[12px] text-foreground truncate">{ch.title}</span>
                    <span className="ml-auto text-[10px] font-mono tabular text-muted-foreground/70 shrink-0">
                      {fmtClock(ch.startT)} – {fmtClock(ch.endT)}
                    </span>
                    {isOwner && (
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          onDelete(ch.id);
                        }}
                        className="w-4 h-4 flex items-center justify-center rounded text-muted-foreground opacity-0 group-hover:opacity-100 hover:text-destructive transition shrink-0"
                        title="Delete chapter"
                      >
                        ✕
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
