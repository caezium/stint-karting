import { useEffect, useRef, useState } from "react";
import { fmtTime } from "../lib/format";

/**
 * The bottom "Type Feedback.." composer that lives at the foot of the comments
 * panel. Always visible, expands as you type. When `t` is provided, the row
 * shows a "@1:39" chip indicating which frame the feedback pins to.
 */
export function CommentComposer({
  t,
  myName,
  onCancel,
  onSubmit,
  onFocus,
  placeholder = "Type Feedback..",
  autoFocus = false,
  alwaysOn = false,
}: {
  t: number | null;
  myName: string;
  onCancel?: () => void;
  onSubmit: (body: string) => Promise<void> | void;
  onFocus?: () => void;
  placeholder?: string;
  autoFocus?: boolean;
  alwaysOn?: boolean;
}) {
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (autoFocus) ref.current?.focus();
  }, [autoFocus]);

  const autoResize = () => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = Math.min(160, el.scrollHeight) + "px";
  };

  const submit = async () => {
    const trimmed = body.trim();
    if (!trimmed) return;
    setBusy(true);
    try {
      await onSubmit(trimmed);
      setBody("");
      autoResize();
    } finally {
      setBusy(false);
    }
  };

  // Compact non-on mode (e.g. inline reply box) — borrow the same input shape.
  if (!alwaysOn) {
    return (
      <div className="surface px-3 py-2">
        <textarea
          ref={ref}
          value={body}
          onChange={(e) => { setBody(e.target.value); autoResize(); }}
          onKeyDown={(e) => {
            if (e.key === "Escape") { e.preventDefault(); onCancel?.(); }
            else if ((e.metaKey || e.ctrlKey) && e.key === "Enter") { e.preventDefault(); submit(); }
          }}
          placeholder={placeholder}
          className="bare-input text-[14px] resize-none"
          rows={1}
        />
        <div className="flex items-center justify-between mt-1.5 text-[11px] text-muted-foreground">
          <span>
            {t === null ? "General" : <>at <span className="font-mono tabular text-foreground">{fmtTime(t)}</span></>}
            <span className="mx-1.5">·</span>
            <span>{myName}</span>
          </span>
          <div className="flex items-center gap-2">
            {onCancel && <button onClick={onCancel} className="hover:text-foreground transition">esc</button>}
            <button onClick={submit} disabled={busy || !body.trim()} className="pill-light !py-1 !px-3">
              {busy ? "…" : "Post"}
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Always-on bottom composer — flask's "Type Feedback.." pill that lives at
  // the bottom of the feedback panel.
  return (
    <div className="surface px-3 py-2.5 rounded-2xl">
      <div className="flex items-end gap-2">
        <textarea
          ref={ref}
          value={body}
          onChange={(e) => { setBody(e.target.value); autoResize(); }}
          onFocus={() => onFocus?.()}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === "Enter") { e.preventDefault(); submit(); }
          }}
          placeholder={placeholder}
          className="bare-input text-[14px] resize-none py-1"
          rows={1}
        />
        {/* Send only shows up when there's content — keep it quiet at rest. */}
        {body.trim().length > 0 && (
          <button onClick={submit} disabled={busy} className="pill-light !py-1 !px-3 shrink-0">
            {busy ? "…" : "Send"}
          </button>
        )}
      </div>
      {/* Pin chip — appears when t is set, "@1:39 · Owner" */}
      {t !== null && (
        <div className="mt-1.5 text-[11px] text-muted-foreground flex items-center gap-1.5">
          <span className="lozenge !text-[10px] !py-0">@ <span className="font-mono tabular ml-0.5">{fmtTime(t)}</span></span>
          <span>·</span>
          <span>{myName}</span>
        </div>
      )}
    </div>
  );
}
