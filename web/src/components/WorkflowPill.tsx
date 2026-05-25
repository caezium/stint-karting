import type { WorkflowStatus } from "../lib/types";

const META: Record<WorkflowStatus, { label: string; bg: string; fg: string }> = {
  review: { label: "REVIEW", bg: "#1a1a1a", fg: "#f0f0e8" },
  rework: { label: "REWORK", bg: "#c1701c", fg: "#f0f0e8" },
  done:   { label: "DONE",   bg: "#2d5a2d", fg: "#f0f0e8" },
};

export function WorkflowPill({ status, onChange }: { status: WorkflowStatus; onChange?: (s: WorkflowStatus) => void }) {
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
      className="text-[10px] font-mono font-bold px-1.5 py-0.5 tracking-wider border-2 border-ink"
      style={{ background: m.bg, color: m.fg }}
    >
      {m.label}
    </button>
  );
}
