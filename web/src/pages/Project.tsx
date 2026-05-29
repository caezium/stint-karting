import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { Breadcrumb } from "../components/Shell";
import { api } from "../lib/api";
import type { Project, Clip, Role, PresenceUser } from "../lib/types";
import { fmtBytes, fmtTime, fmtDateShort } from "../lib/format";
import { WorkflowPill } from "../components/WorkflowPill";
import { ShareDialog } from "../components/ShareDialog";
import { GuestJoin } from "../components/GuestJoin";
import { PresenceBar } from "../components/PresenceBar";
import { connectWs } from "../lib/ws";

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
      } catch (e) {
        setError((e as Error).message);
      } finally {
        setUploading(null);
      }
    },
    [id],
  );

  const onCycleStatus = async (clip: Clip) => {
    const order: Clip["workflowStatus"][] = ["review", "rework", "done"];
    const next = order[(order.indexOf(clip.workflowStatus) + 1) % order.length]!;
    setClips((arr) => arr.map((c) => (c.id === clip.id ? { ...c, workflowStatus: next } : c)));
    try { await api.updateClip(clip.id, { workflowStatus: next }); } catch { /* WS reconciles */ }
  };

  const onDeleteClip = async (clip: Clip) => {
    if (!confirm(`Delete "${clip.name}"?`)) return;
    try { await api.deleteClip(clip.id); setClips((arr) => arr.filter((c) => c.id !== clip.id)); }
    catch (e) { setError((e as Error).message); }
  };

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

  const shareUrl = project.shareToken ? `${location.origin}/p/${project.id}?t=${project.shareToken}` : "";

  return (
    <div className="min-h-screen flex flex-col bg-background text-foreground">
      <header className="flex items-center justify-between px-4 h-14 shrink-0">
        <Breadcrumb
          items={[
            { kind: "wordmark", label: "stint", to: "/" },
            { kind: "slash" },
            { kind: "icon-text", icon: "folder", label: project.name },
          ]}
        />
        <div className="flex items-center gap-2">
          <PresenceBar users={presence} />
          {role === "owner" && (
            <button onClick={() => setShowShare(true)} className="pill-light">Share</button>
          )}
        </div>
      </header>

      <main className="flex-1 max-w-5xl w-full mx-auto px-6 pb-12">
        <div className="text-center pt-8 pb-6">
          <div dir="auto" className="serif-italic text-4xl text-foreground">{project.name}</div>
          {project.description && (
            <p dir="auto" className="text-muted-foreground text-sm mt-2 max-w-2xl mx-auto">{project.description}</p>
          )}
        </div>

        {role === "owner" && (
          <label
            onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(false);
              const f = e.dataTransfer.files?.[0];
              if (f) onAddFile(f);
            }}
            className={`asset-card flex flex-col items-center justify-center py-9 cursor-pointer transition ${
              dragOver ? "bg-foreground/[0.08]" : "hover:bg-foreground/[0.06]"
            }`}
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
            <span className="w-10 h-10 rounded-full border border-foreground/15 flex items-center justify-center text-muted-foreground mb-2">
              <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
                <path d="M9 14 V 4 M 5 8 L 9 4 L 13 8"/>
              </svg>
            </span>
            <span className="text-[14px] text-muted-foreground">Add an Asset</span>
          </label>
        )}

        {uploading && (
          <div className="mt-3 surface px-3 py-2">
            <div className="text-[11px] text-muted-foreground mb-1">
              Uploading · {Math.round(uploading.progress * 100)}%
            </div>
            <div dir="auto" className="text-sm truncate text-foreground">{uploading.name}</div>
            <div className="mt-2 h-1 rounded-full bg-foreground/8 overflow-hidden">
              <div className="h-full bluey-white-gradient transition-[width]" style={{ width: `${uploading.progress * 100}%` }} />
            </div>
          </div>
        )}

        {error && (
          <div className="mt-3 surface px-3 py-2 text-sm text-destructive flex items-center justify-between gap-3">
            <span>{error}</span>
            <button onClick={() => setError(null)} className="text-muted-foreground hover:text-foreground">✕</button>
          </div>
        )}

        {clips.length > 0 && (
          <>
            <div className="mt-10 mb-3 flex items-center gap-1.5 text-[14px] text-muted-foreground">
              <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.5"><circle cx="7" cy="7" r="5"/><path d="M7 4v3l2 1" strokeLinecap="round"/></svg>
              Last opened
            </div>
            <ul className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {clips.map((c) => (
                <ClipTile
                  key={c.id}
                  clip={c}
                  isOwner={role === "owner"}
                  onCycleStatus={() => onCycleStatus(c)}
                  onDelete={() => onDeleteClip(c)}
                />
              ))}
            </ul>
          </>
        )}

        {clips.length === 0 && !uploading && (
          <div className="mt-10 text-center text-muted-foreground text-sm">
            {role === "owner" ? "Drop your first clip above." : "Waiting for the owner to upload."}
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

function ClipTile({
  clip,
  isOwner,
  onCycleStatus,
  onDelete,
}: {
  clip: Clip;
  isOwner: boolean;
  onCycleStatus: () => void;
  onDelete: () => void;
}) {
  return (
    <li>
      <Link
        to={`/c/${clip.id}`}
        className="block rounded-2xl overflow-hidden bg-foreground/5 hover:bg-foreground/8 transition border border-border/60 group"
      >
        <div className="relative aspect-video bg-black flex items-center justify-center">
          {clip.videoFilename ? (
            <svg width="22" height="22" viewBox="0 0 22 22" fill="currentColor" className="text-muted-foreground group-hover:text-foreground transition" aria-hidden>
              <path d="M7 5 L 17 11 L 7 17 Z"/>
            </svg>
          ) : (
            <span className="text-[11px] text-muted-foreground">Uploading…</span>
          )}
          {clip.videoDurationSeconds && (
            <div className="absolute bottom-2 right-2 text-[11px] font-mono tabular bg-black/70 backdrop-blur text-foreground rounded-md px-1.5 py-0.5">
              {fmtTime(clip.videoDurationSeconds)}
            </div>
          )}
          <div className="absolute top-2 left-2">
            <WorkflowPill status={clip.workflowStatus} onChange={isOwner ? () => onCycleStatus() : undefined} />
          </div>
        </div>
        <div className="px-3 py-2 text-[13px] flex items-center justify-between">
          <span dir="auto" className="text-foreground truncate">{clip.name}</span>
          <span className="text-muted-foreground text-[11px] shrink-0 ml-2">{fmtDateShort(clip.createdAt)}</span>
        </div>
        {isOwner && (
          <div className="border-t border-border/60 px-3 py-1 flex items-center justify-between opacity-0 group-hover:opacity-100 transition">
            <button
              onClick={(e) => { e.preventDefault(); onCycleStatus(); }}
              className="text-[11px] text-muted-foreground hover:text-foreground transition"
            >
              Cycle status
            </button>
            <button
              onClick={(e) => { e.preventDefault(); onDelete(); }}
              className="text-[11px] text-muted-foreground hover:text-destructive transition"
            >
              Delete
            </button>
          </div>
        )}
      </Link>
    </li>
  );
}
