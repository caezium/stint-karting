import { useState } from "react";

export function ShareDialog({ shareUrl, onClose }: { shareUrl: string; onClose: () => void }) {
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true); setError(null);
    } catch { setError("Clipboard access failed. Select and copy the link above."); }
  };
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <div className="surface w-full max-w-md anim-fade" onClick={(e) => e.stopPropagation()}>
        <div className="px-5 py-4 border-b border-border">
          <div className="serif-italic text-2xl text-foreground">Share</div>
          <div className="text-[12px] text-muted-foreground mt-0.5">
            Anyone with this link can view and comment.
          </div>
        </div>
        <div className="p-5 space-y-3">
          <div className="px-3 py-2.5 rounded-lg bg-foreground/5 border border-border font-mono text-[12px] break-all text-muted-foreground">
            {shareUrl}
          </div>
          {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
          <div className="flex items-center justify-end gap-2">
            <button onClick={onClose} className="pill-ghost">Close</button>
            <button onClick={copy} className="pill-light">{copied ? "Copied" : "Copy link"}</button>
          </div>
        </div>
      </div>
    </div>
  );
}
