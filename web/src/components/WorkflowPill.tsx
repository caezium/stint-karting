import type { WorkflowStatus } from "../lib/types";

// Soft, muted pills that read on dark. Each status has a faint tinted
// background + matching text — flask's vibe (subtle, monochrome+1 accent
// at most), not lawn's solid-block brutalist chips.
const META: Record<WorkflowStatus, { label: string; cls: string }> = {
  review: { label: "Review", cls: "bg-white/8 text-ink-soft border-white/10" },
  rework: { label: "Rework", cls: "bg-amber-500/12 text-amber-300 border-amber-500/25" },
  done:   { label: "Done",   cls: "bg-soft-green/15 text-soft-green border-soft-green/30" },
};

export function WorkflowPill({
  status,
  onChange,
}: {
  status: WorkflowStatus;
  onChange?: (s: WorkflowStatus) => void;
}) {
  const m = META[status];
  const order: WorkflowStatus[] = ["review", "rework", "done"];
  const next = () => {
    if (!onChange) return;
    const idx = order.indexOf(status);
    onChange(order[(idx + 1) % order.length]!);
  };
  return (
    <button
      type="button"
      onClick={onChange ? next : undefined}
      disabled={!onChange}
      title={onChange ? "Click to cycle status" : ""}
      className={`text-[11px] font-medium px-2 py-0.5 rounded-full border transition ${m.cls} ${onChange ? "hover:brightness-125 cursor-pointer" : "cursor-default"}`}
    >
      {m.label}
    </button>
  );
}
