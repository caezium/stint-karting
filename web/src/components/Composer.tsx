import { useEffect, useRef, useState } from "react";
import { fmtTime } from "../lib/format";

export function CommentComposer({
  t,
  myName,
  onCancel,
  onSubmit,
  placeholder = "Pin a thought to this frame…",
  autoFocus = true,
}: {
  t: number | null;
  myName: string;
  onCancel?: () => void;
  onSubmit: (body: string) => Promise<void> | void;
  placeholder?: string;
  autoFocus?: boolean;
}) {
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (autoFocus) ref.current?.focus();
  }, [autoFocus]);

  const submit = async () => {
    const trimmed = body.trim();
    if (!trimmed) return;
    setBusy(true);
    try {
      await onSubmit(trimmed);
      setBody("");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="brut-card p-3 anim-fade">
      <div className="flex items-center justify-between mb-2">
        <div className="text-[11px] text-mute">
          {t === null ? (
            "General"
          ) : (
            <>
              At <span className="font-mono tabular text-ink-soft">{fmtTime(t)}</span>
            </>
          )}
          <span className="mx-1.5 text-rule">·</span>
          <span className="text-ink-soft">{myName}</span>
        </div>
        {onCancel && (
          <button
            onClick={onCancel}
            className="text-[11px] text-mute hover:text-ink-soft transition"
            title="Cancel (esc)"
          >
            esc
          </button>
        )}
      </div>
      <textarea
        ref={ref}
        value={body}
        onChange={(e) => setBody(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            onCancel?.();
          } else if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
            e.preventDefault();
            submit();
          }
        }}
        rows={2}
        placeholder={placeholder}
        className="brut-input resize-y text-sm leading-snug"
      />
      <div className="mt-2 flex items-center justify-between">
        <span className="text-[11px] text-mute">
          <kbd className="font-mono text-ink-soft">⌘↵</kbd> to post
        </span>
        <button onClick={submit} disabled={busy || !body.trim()} className="brut-btn !text-xs">
          {busy ? "Posting…" : "Post"}
        </button>
      </div>
    </div>
  );
}
