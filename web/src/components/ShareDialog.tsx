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
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <div className="brut-card w-full max-w-md anim-fade" onClick={(e) => e.stopPropagation()}>
        <div className="px-5 py-4 border-b border-rule">
          <div className="display text-xl">Share</div>
          <div className="text-[12px] text-mute mt-0.5">
            Anyone with this link can view and comment.
          </div>
        </div>
        <div className="p-5 space-y-3">
          <div className="px-3 py-2.5 rounded-lg bg-cream-strong border border-rule font-mono text-xs break-all text-ink-soft">
            {shareUrl}
          </div>
          <div className="flex items-center justify-end gap-2">
            <button onClick={onClose} className="brut-btn-ghost">Close</button>
            <button onClick={copy} className="brut-btn">{copied ? "Copied" : "Copy link"}</button>
          </div>
        </div>
      </div>
    </div>
  );
}
