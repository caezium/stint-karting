import type { WorkflowStatus } from "../lib/types";

// Flask "Done" / "Important" style chips, plus a neutral "Review" default.
const META: Record<WorkflowStatus, { label: string; cls: string }> = {
  review: { label: "Review", cls: "chip bg-foreground/8 text-muted-foreground border border-border" },
  rework: { label: "Important", cls: "chip chip-important" },
  done:   { label: "Done",   cls: "chip chip-done" },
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
      title={onChange ? "Cycle status" : undefined}
      className={`${m.cls} ${onChange ? "hover:brightness-110 cursor-pointer" : "cursor-default"}`}
    >
      {m.label}
    </button>
  );
}
