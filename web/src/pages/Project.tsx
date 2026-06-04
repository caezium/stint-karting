import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { api } from "../lib/api";
import type { Project, Clip, Role, PresenceUser } from "../lib/types";
import { fmtBytes, fmtTime } from "../lib/format";
import { ShareDialog } from "../components/ShareDialog";
import { GuestJoin } from "../components/GuestJoin";
import { firstGrapheme } from "../lib/text";
import { connectWs } from "../lib/ws";

/**
 * The dashboard, rebuilt as flask's /dash app-shell:
 *  - a persistent left sidebar (workspace switcher, search, "Last Opened",
 *    "Assets" list with thumbnails, a bottom card), and
 *  - a main drop-zone ("Drop an asset to give feedback to") that uploads video.
 * A stint project maps onto a flask workspace; clips map onto assets.
 */

export function ProjectPage() {
  const { id = "" } = useParams();
  const [params] = useSearchParams();
  const tokenFromUrl = params.get("t");
  const nav = useNavigate();

  const [project, setProject] = useState<Project | null>(null);
  const [role, setRole] = useState<Role | null>(null);
  const [clips, setClips] = useState<Clip[]>([]);
  const [presence, setPresence] = useState<PresenceUser[]>([]);
  const [needsGuestName, setNeedsGuestName] = useState(false);
  const [myName, setMyName] = useState("");
  const [showShare, setShowShare] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [uploading, setUploading] = useState<{ name: string; progress: number } | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [query, setQuery] = useState("");
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let cancel = false;
    (async () => {
      if (tokenFromUrl) {
        try { await api.claimProject(id, tokenFromUrl); } catch { /* swallow */ }
      }
      try {
        const r = await api.getProject(id, tokenFromUrl);
        if (cancel) return;
        setProject(r.project);
        setRole(r.role);
        if (r.role === "owner") setMyName("Owner");
        else {
          const stored = localStorage.getItem(`guestName:${id}`);
          if (stored) setMyName(stored);
          else setNeedsGuestName(true);
        }
        const c = await api.listClips(id);
        if (!cancel) setClips(c.clips);
      } catch (e) {
        setError((e as Error).message);
      }
    })();
    return () => { cancel = true; };
  }, [id, tokenFromUrl]);

  useEffect(() => {
    if (!project || !role) return;
    const ownerKey = role === "owner" ? localStorage.getItem(`owner:${id}`) : null;
    return connectWs(
      id,
      {
        name: myName || (role === "owner" ? "Owner" : "Guest"),
        ownerKey,
        shareToken: role === "guest" ? tokenFromUrl : null,
      },
      {
        onEvent: (e) => {
          if (e.type === "clip.created") {
            setClips((arr) => (arr.some((x) => x.id === e.clip.id) ? arr : [...arr, e.clip]).sort(byOrder));
          } else if (e.type === "clip.updated") {
            setClips((arr) => arr.map((x) => (x.id === e.clip.id ? e.clip : x)).sort(byOrder));
          } else if (e.type === "clip.deleted") {
            setClips((arr) => arr.filter((x) => x.id !== e.id));
          } else if (e.type === "presence") {
            setPresence(e.users);
          } else if (e.type === "project.updated") {
            setProject((p) => (p ? { ...p, ...(e.project as Partial<Project>) } : p));
          }
        },
      },
    );
  }, [id, project, role, myName, tokenFromUrl]);

  const onGuestName = (name: string) => {
    localStorage.setItem(`guestName:${id}`, name);
    setMyName(name);
    setNeedsGuestName(false);
  };

  async function probeDuration(f: File): Promise<number | null> {
    return new Promise((resolve) => {
      const v = document.createElement("video");
      v.preload = "metadata";
      v.muted = true;
      v.onloadedmetadata = () => {
        const d = Number.isFinite(v.duration) ? v.duration : null;
        URL.revokeObjectURL(v.src);
        resolve(d);
      };
      v.onerror = () => { URL.revokeObjectURL(v.src); resolve(null); };
      v.src = URL.createObjectURL(f);
    });
  }

  const onAddFile = useCallback(
    async (file: File) => {
      const MAX = 30 * 1024 * 1024 * 1024;
      if (file.size > MAX) {
        setError(`That file is ${fmtBytes(file.size)} — over the 30 GB limit.`);
        return;
      }
      setError(null);
      setUploading({ name: file.name, progress: 0 });
      try {
        const created = await api.createClip(id, { name: file.name.replace(/\.[^.]+$/, "") });
        const dur = await probeDuration(file);
        await api.uploadClipVideo(created.clip.id, file, dur ?? undefined, (pct) =>
          setUploading({ name: file.name, progress: pct }),
        );
        nav(`/c/${created.clip.id}`);
      } catch (e) {
        setError((e as Error).message);
      } finally {
        setUploading(null);
      }
    },
    [id, nav],
  );

  const onDeleteClip = async (clip: Clip) => {
    if (!confirm(`Delete "${clip.name}"?`)) return;
    try { await api.deleteClip(clip.id); setClips((arr) => arr.filter((c) => c.id !== clip.id)); }
    catch (e) { setError((e as Error).message); }
  };

  const recentClips = useMemo(() => {
    let ids: string[] = [];
    try { ids = JSON.parse(localStorage.getItem(`recent:${id}`) || "[]"); } catch { /* noop */ }
    const byId = new Map(clips.map((c) => [c.id, c]));
    return ids.map((cid) => byId.get(cid)).filter((c): c is Clip => Boolean(c)).slice(0, 3);
  }, [clips, id]);

  const visibleClips = useMemo(() => {
    const q = query.trim().toLowerCase();
    const sorted = [...clips].sort(byOrder);
    return q ? sorted.filter((c) => c.name.toLowerCase().includes(q)) : sorted;
  }, [clips, query]);

  if (error && !project) {
    return (
      <div className="min-h-screen bg-background text-foreground flex items-center justify-center text-center px-6">
        <div>
          <div className="serif-italic text-3xl mb-2">Can't open this project</div>
          <div className="text-muted-foreground text-sm">{error}</div>
          <button onClick={() => nav("/")} className="pill-light mt-4">Home</button>
        </div>
      </div>
    );
  }
  if (!project) {
    return (
      <div className="min-h-screen bg-background text-foreground flex items-center justify-center text-muted-foreground text-sm">
        Loading…
      </div>
    );
  }
  if (needsGuestName) return <GuestJoin onSubmit={onGuestName} />;

  const isOwner = role === "owner";
  const shareUrl = project.shareToken ? `${location.origin}/p/${project.id}?t=${project.shareToken}` : "";

  return (
    <div className="h-screen flex bg-background text-foreground overflow-hidden">
      {/* ---------------- Sidebar ---------------- */}
      <aside className="w-64 shrink-0 border-r border-border flex flex-col h-full">
        {/* header: wordmark + you */}
        <div className="px-3 pt-3 pb-2 flex items-center justify-between">
          <Link to="/" className="wordmark text-[20px] text-foreground hover:opacity-90 transition">stint</Link>
          <span
            title={myName}
            className="w-7 h-7 rounded-full bg-foreground/12 text-foreground text-[11px] font-medium flex items-center justify-center"
          >
            {firstGrapheme(myName || "?")}
          </span>
        </div>

        {/* workspace switcher */}
        <div className="px-2.5">
          <div className="group/ws flex items-center gap-2 h-9 px-2 rounded-lg bg-foreground/[0.06] hover:bg-foreground/[0.1] transition">
            <button onClick={() => nav("/")} className="flex items-center gap-2 min-w-0 flex-1 text-left" title="Switch workspace">
              <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" className="shrink-0 text-muted-foreground">
                <rect x="2" y="2" width="5" height="5" rx="1"/><rect x="9" y="2" width="5" height="5" rx="1"/><rect x="2" y="9" width="5" height="5" rx="1"/><rect x="9" y="9" width="5" height="5" rx="1"/>
              </svg>
              <span dir="auto" className="text-[13px] text-foreground truncate">{project.name}</span>
            </button>
            <button
              onClick={() => isOwner && setShowShare(true)}
              className="icon-btn !w-6 !h-6 opacity-60 hover:opacity-100"
              title={isOwner ? "Share project" : "Project"}
              aria-label="Project settings"
            >
              <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3">
                <circle cx="8" cy="8" r="2" />
                <path d="M8 1.5v1.6M8 12.9v1.6M3.4 3.4l1.1 1.1M11.5 11.5l1.1 1.1M1.5 8h1.6M12.9 8h1.6M3.4 12.6l1.1-1.1M11.5 4.5l1.1-1.1" strokeLinecap="round" />
              </svg>
            </button>
          </div>
        </div>

        {/* search */}
        <div className="px-2.5 mt-2">
          <div className="relative">
            <svg className="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none" width="13" height="13" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden><circle cx="6" cy="6" r="4"/><path d="m9 9 3 3" strokeLinecap="round"/></svg>
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search"
              dir="auto"
              className="w-full bg-foreground/[0.04] border border-transparent focus:border-border rounded-lg py-1.5 pl-7 pr-2 text-[13px] text-foreground placeholder:text-muted-foreground outline-none transition"
            />
          </div>
        </div>

        {/* lists */}
        <div className="flex-1 overflow-y-auto px-2.5 mt-3 min-h-0">
          {recentClips.length > 0 && !query && (
            <>
              <SectionLabel>Last Opened</SectionLabel>
              <div className="mb-3">
                {recentClips.map((c) => (
                  <AssetRow key={`recent-${c.id}`} clip={c} onOpen={() => nav(`/c/${c.id}`)} />
                ))}
              </div>
            </>
          )}

          <SectionLabel>Assets</SectionLabel>
          {visibleClips.length === 0 ? (
            <div className="px-2 py-2 text-[13px] text-muted-foreground">
              {query ? "No matches." : isOwner ? "No assets yet." : "Nothing uploaded yet."}
            </div>
          ) : (
            <div>
              {visibleClips.map((c) => (
                <AssetRow
                  key={c.id}
                  clip={c}
                  onOpen={() => nav(`/c/${c.id}`)}
                  onDelete={isOwner ? () => onDeleteClip(c) : undefined}
                />
              ))}
            </div>
          )}
        </div>

        {/* bottom card */}
        <div className="p-2.5">
          <div className="rounded-2xl border border-border/70 bg-foreground/[0.03] p-3 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div dir="auto" className="text-[12px] text-foreground truncate">{project.name}</div>
              <div className="text-[11px] text-muted-foreground">Local · no account</div>
            </div>
            {isOwner && shareUrl && (
              <button onClick={() => setShowShare(true)} className="pill-light !py-1 !px-3 shrink-0">Share</button>
            )}
          </div>
        </div>
      </aside>

      {/* ---------------- Main: drop zone ---------------- */}
      <main className="flex-1 min-w-0 relative flex flex-col">
        {isOwner ? (
          <label
            onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(false);
              const f = e.dataTransfer.files?.[0];
              if (f) onAddFile(f);
            }}
            className={`flex-1 flex flex-col items-center justify-center cursor-pointer transition-colors ${dragOver ? "bg-foreground/[0.04]" : ""}`}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept="video/*"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) onAddFile(f);
                if (fileInputRef.current) fileInputRef.current.value = "";
              }}
            />
            <FileGlyph />
            <div className="mt-4 text-[15px] text-muted-foreground">
              Drop <span className="text-foreground">an asset</span> to give feedback to
            </div>
            <div className="mt-5 flex items-center gap-2.5">
              <span className="pill-light !py-2 !px-4 !text-[13px]">
                <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M8 11V3m0 0L5 6m3-3 3 3M3 13h10"/></svg>
                Upload
              </span>
            </div>
          </label>
        ) : (
          <div className="flex-1 flex flex-col items-center justify-center">
            <FileGlyph />
            <div className="mt-4 text-[15px] text-muted-foreground">
              {clips.length > 0 ? "Pick an asset on the left to review." : "Waiting for the owner to upload."}
            </div>
          </div>
        )}

        {uploading && (
          <div className="absolute bottom-4 left-1/2 -translate-x-1/2 w-[min(420px,90%)] surface px-3.5 py-3 anim-fade">
            <div className="flex items-center justify-between text-[11px] text-muted-foreground mb-1">
              <span>Uploading</span>
              <span className="tabular">{Math.round(uploading.progress * 100)}%</span>
            </div>
            <div dir="auto" className="text-sm truncate text-foreground">{uploading.name}</div>
            <div className="mt-2 h-1 rounded-full bg-foreground/8 overflow-hidden">
              <div className="h-full bluey-white-gradient transition-[width]" style={{ width: `${uploading.progress * 100}%` }} />
            </div>
          </div>
        )}

        {error && (
          <div className="absolute bottom-4 right-4 surface px-3 py-2 text-sm text-destructive flex items-center justify-between gap-3 anim-fade">
            <span>{error}</span>
            <button onClick={() => setError(null)} className="text-muted-foreground hover:text-foreground">✕</button>
          </div>
        )}
      </main>

      {showShare && shareUrl && <ShareDialog shareUrl={shareUrl} onClose={() => setShowShare(false)} />}
    </div>
  );
}

function byOrder(a: Clip, b: Clip): number {
  if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
  return a.createdAt.localeCompare(b.createdAt);
}

function SectionLabel({ children }: { children: React.ReactNode }) {
  return <div className="px-2 pb-1.5 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">{children}</div>;
}

function AssetRow({ clip, onOpen, onDelete }: { clip: Clip; onOpen: () => void; onDelete?: () => void }) {
  return (
    <div className="group/row relative">
      <button
        onClick={onOpen}
        className="w-full flex items-center gap-2.5 px-2 py-1.5 rounded-lg hover:bg-foreground/[0.06] transition text-left"
      >
        <span className="w-9 h-6 rounded-[5px] bg-black/60 ring-1 ring-foreground/10 flex items-center justify-center shrink-0 overflow-hidden">
          {clip.videoFilename ? (
            <svg width="11" height="11" viewBox="0 0 12 12" fill="currentColor" className="text-muted-foreground"><path d="M4 3 L9 6 L4 9 Z"/></svg>
          ) : (
            <span className="w-1.5 h-1.5 rounded-full bg-warning/80 animate-pulse" />
          )}
        </span>
        <span dir="auto" className="text-[13px] text-muted-foreground group-hover/row:text-foreground transition truncate flex-1">{clip.name}</span>
        {clip.videoDurationSeconds ? (
          <span className="text-[10px] font-mono tabular text-muted-foreground/70 shrink-0">{fmtTime(clip.videoDurationSeconds)}</span>
        ) : null}
      </button>
      {onDelete && (
        <button
          onClick={(e) => { e.stopPropagation(); onDelete(); }}
          className="absolute right-1.5 top-1/2 -translate-y-1/2 w-5 h-5 rounded-md items-center justify-center text-muted-foreground hover:text-destructive hover:bg-foreground/8 transition hidden group-hover/row:flex"
          title="Delete asset"
        >✕</button>
      )}
    </div>
  );
}

function FileGlyph() {
  return (
    <div className="w-24 h-28 rounded-2xl bg-foreground/[0.05] border border-foreground/[0.06] relative">
      <div className="absolute top-0 right-0 w-7 h-7 rounded-bl-2xl rounded-tr-2xl bg-background border-l border-b border-foreground/[0.06]" />
    </div>
  );
}
