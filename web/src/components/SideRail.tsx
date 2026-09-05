/**
 * The vertical tab spine down the edge of the workspace, lifted from
 * LapInsight's LAPS / LAYOUTS / NOTES rail. Sideways text, so it costs ~28px of
 * width instead of a whole tab bar, and it keeps the three views one click
 * apart without a dropdown.
 *
 * "LAYOUTS" becomes "MAP" here — stint has a GPS track map to show, and it
 * doesn't have LapInsight's saveable multi-pane workspace presets.
 */

export type RailTab = "laps" | "map" | "notes";

const TABS: { key: RailTab; label: string }[] = [
  { key: "laps", label: "LAPS" },
  { key: "map", label: "MAP" },
  { key: "notes", label: "NOTES" },
];

export function SideRail({
  active,
  onChange,
  counts,
}: {
  active: RailTab;
  onChange: (t: RailTab) => void;
  /** Optional badge numbers, e.g. how many notes are open. */
  counts?: Partial<Record<RailTab, number>>;
}) {
  return (
    <div className="shrink-0 w-7 flex flex-col items-center gap-1 pt-2">
      {TABS.map((tab) => {
        const on = active === tab.key;
        const n = counts?.[tab.key];
        return (
          <button
            key={tab.key}
            onClick={() => onChange(tab.key)}
            className={`group relative w-7 rounded-md py-2.5 transition-colors ${
              on ? "bg-foreground/10 text-foreground" : "text-muted-foreground hover:bg-foreground/[0.05] hover:text-foreground"
            }`}
            title={tab.label}
            aria-pressed={on}
          >
            <span
              className="block text-[10px] tracking-[0.14em] font-medium select-none"
              style={{ writingMode: "vertical-rl", textOrientation: "mixed" }}
            >
              {tab.label}
            </span>
            {n !== undefined && n > 0 && (
              <span className="absolute -right-0.5 top-1 w-1.5 h-1.5 rounded-full bg-success" />
            )}
          </button>
        );
      })}
    </div>
  );
}
