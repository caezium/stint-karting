import { useState } from "react";

/**
 * Flask's editor Share control: a dropdown anchored under the "Share" button
 * (not a modal). Copy Link / Download, then the access rows, then "More".
 */
export function ShareMenu({
  shareUrl,
  videoUrl,
  downloadName,
  projectName,
  onMore,
}: {
  shareUrl: string;
  videoUrl: string | null;
  downloadName: string;
  projectName: string;
  onMore?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true); setError(null);
    } catch { setError("Clipboard access failed. Select and copy this link."); }
  };

  return (
    <div className="relative">
      <button onClick={() => setOpen((v) => !v)} className="pill-light">Share</button>
      {open && (
        <>
          <div className="fixed inset-0 z-30" onClick={() => setOpen(false)} />
          <div className="absolute top-9 right-0 z-40 glass-menu w-[320px] p-1.5 anim-fade">
            <Item
              icon={<LinkIcon />}
              label={copied ? "Copied!" : "Copy Link"}
              onClick={() => { void copy(); }}
            />
            {error && <div className="px-3 py-2"><p role="alert" className="text-xs text-destructive">{error}</p><input aria-label="Share link" readOnly value={shareUrl} onFocus={(event) => event.currentTarget.select()} className="w-full mt-2 text-xs bg-background" /></div>}
            {videoUrl && (
              <a href={videoUrl} download={downloadName} className="w-full px-3 py-2 rounded-xl flex items-center gap-2.5 text-[14px] text-foreground hover:bg-foreground/8 transition">
                <DownloadIcon /><span>Download</span>
              </a>
            )}

            <div className="my-1.5 mx-1 h-px bg-foreground/10" />

            <Row
              avatar={<span className="w-7 h-7 rounded-full bg-foreground/15 text-foreground text-[11px] font-medium flex items-center justify-center">O</span>}
              title="You"
              sub="Creator"
              right={<span className="text-[12px] text-muted-foreground">Full Access</span>}
            />
            <Row
              avatar={
                <span className="w-7 h-7 rounded-full bg-foreground/8 text-muted-foreground flex items-center justify-center">
                  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4"><circle cx="5.5" cy="6" r="2.2"/><circle cx="11" cy="6.5" r="1.8"/><path d="M2 13c.4-2 1.8-3 3.5-3s3.1 1 3.5 3M9.5 12.5c.3-1.4 1.3-2.2 2.5-2.2s2 .7 2.3 2" strokeLinecap="round"/></svg>
                </span>
              }
              title={projectName}
              sub="Workspace"
              right={<span className="text-[12px] text-muted-foreground flex items-center gap-1">Full Access<Chevron /></span>}
            />
            <Row
              avatar={
                <span className="w-7 h-7 rounded-full bg-foreground/8 text-muted-foreground flex items-center justify-center">
                  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4"><circle cx="8" cy="8" r="6"/><path d="M2 8h12M8 2c1.8 2 1.8 10 0 12M8 2c-1.8 2-1.8 10 0 12" /></svg>
                </span>
              }
              title="Anyone with the Link"
              sub="Public access"
              right={<span className="text-[12px] text-muted-foreground flex items-center gap-1">Can Comment<Chevron /></span>}
            />

            {onMore && (
              <>
                <div className="my-1.5 mx-1 h-px bg-foreground/10" />
                <button
                  onClick={() => { setOpen(false); onMore(); }}
                  className="w-full px-3 py-2 rounded-xl flex items-center justify-between text-[14px] text-foreground hover:bg-foreground/8 transition"
                >
                  <span>More</span>
                  <Chevron right />
                </button>
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
}

function Item({ icon, label, onClick }: { icon: React.ReactNode; label: string; onClick: () => void }) {
  return (
    <button onClick={onClick} className="w-full px-3 py-2 rounded-xl flex items-center gap-2.5 text-[14px] text-foreground hover:bg-foreground/8 transition">
      <span className="text-muted-foreground">{icon}</span>
      <span>{label}</span>
    </button>
  );
}

function Row({ avatar, title, sub, right }: { avatar: React.ReactNode; title: string; sub: string; right: React.ReactNode }) {
  return (
    <div className="w-full px-2.5 py-1.5 rounded-xl flex items-center gap-2.5">
      {avatar}
      <div className="min-w-0 flex-1">
        <div className="text-[13px] text-foreground truncate leading-tight">{title}</div>
        <div className="text-[11px] text-muted-foreground leading-tight">{sub}</div>
      </div>
      {right}
    </div>
  );
}

function LinkIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
      <path d="M6.5 9.5 9.5 6.5M7 4.5 8 3.5a2.5 2.5 0 0 1 3.5 3.5l-1 1M9 11.5 8 12.5a2.5 2.5 0 0 1-3.5-3.5l1-1" />
    </svg>
  );
}
function DownloadIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
      <path d="M8 2v8m0 0L5 7m3 3 3-3M3 13h10" />
    </svg>
  );
}
function Chevron({ right }: { right?: boolean }) {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className="opacity-60">
      {right ? <path d="M4.5 3 7.5 6 4.5 9" /> : <path d="M3 4.5 6 7.5 9 4.5" />}
    </svg>
  );
}
