import { useState } from "react";

export function ShareDialog({
  shareUrl,
  onClose,
}: {
  shareUrl: string;
  onClose: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch { /* noop */ }
  };
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink/75 p-4" onClick={onClose}>
      <div className="brut-card w-full max-w-md" onClick={(e) => e.stopPropagation()}>
        <div className="px-5 py-4 border-b-2 border-ink">
          <div className="heading text-xl">SHARE</div>
          <div className="text-[11px] font-mono uppercase tracking-widest text-mute mt-0.5">
            Anyone with this link can view + comment.
          </div>
        </div>
        <div className="p-5 space-y-3">
          <div className="brut-card p-3 font-mono text-xs break-all bg-cream-soft">{shareUrl}</div>
          <div className="flex items-center justify-end gap-2">
            <button onClick={onClose} className="brut-btn-ghost">CLOSE</button>
            <button onClick={copy} className="brut-btn">{copied ? "COPIED" : "COPY LINK"}</button>
          </div>
        </div>
      </div>
    </div>
  );
}
