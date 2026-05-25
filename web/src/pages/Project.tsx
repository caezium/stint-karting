import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { Shell, TopNav } from "../components/Shell";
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
  const [myName, setMyName] = useState<string>("");
  const [showShare, setShowShare] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [uploading, setUploading] = useState<{ name: string; progress: number } | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Initial load: claim share token (if present), fetch project + clips
  useEffect(() => {
    let cancel = false;
    (async () => {
      if (tokenFromUrl) {
        try { await api.claimProject(id, tokenFromUrl); } catch { /* fall through */ }
      }
      try {
        const r = await api.getProject(id, tokenFromUrl);
        if (cancel) return;
        setProject(r.project);
        setRole(r.role);
        if (r.role === "owner") {
          setMyName("Owner");
        } else {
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

  // WebSocket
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
      v.onerror = () => {
        URL.revokeObjectURL(v.src);
        resolve(null);
      };
      v.src = URL.createObjectURL(f);
    });
  }

  const onAddFile = useCallback(
    async (file: File) => {
      const MAX = 30 * 1024 * 1024 * 1024;
      if (file.size > MAX) {
        setError(`That file is ${fmtBytes(file.size)} — over the 30 GB limit. Trim it or restart with STINT_MAX_VIDEO_GB=<n>.`);
        return;
      }
      setError(null);
      setUploading({ name: file.name, progress: 0 });
      try {
        const clipName = file.name.replace(/\.[^.]+$/, "");
        const created = await api.createClip(id, { name: clipName });
        const dur = await probeDuration(file);
        await api.uploadClipVideo(created.clip.id, file, dur ?? undefined, (pct) =>
          setUploading({ name: file.name, progress: pct }),
        );
        // WS will sync the updated clip, but optimistic update too:
        setClips((arr) => arr.map((c) => (c.id === created.clip.id ? { ...c, videoFilename: "pending" } : c)));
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
    try {
      await api.updateClip(clip.id, { workflowStatus: next });
    } catch { /* WS will reconcile */ }
  };

  const onDeleteClip = async (clip: Clip) => {
    if (!confirm(`Delete "${clip.name}"? This removes the video file too.`)) return;
    try {
      await api.deleteClip(clip.id);
      setClips((arr) => arr.filter((c) => c.id !== clip.id));
    } catch (e) {
      setError((e as Error).message);
    }
  };

  if (error && !project) {
    return (
      <Shell>
        <div className="flex-1 flex items-center justify-center text-center px-6">
          <div>
            <div className="display text-3xl mb-2">Can't open</div>
            <div className="text-mute text-sm">{error}</div>
            <button onClick={() => nav("/")} className="brut-btn mt-4">Home</button>
          </div>
        </div>
      </Shell>
    );
  }
  if (!project) {
    return (
      <Shell>
        <div className="flex-1 flex items-center justify-center text-mute text-sm">Loading…</div>
      </Shell>
    );
  }
  if (needsGuestName) {
    return <GuestJoin onSubmit={onGuestName} />;
  }

  const shareUrl = project.shareToken
    ? `${location.origin}/p/${project.id}?t=${project.shareToken}`
    : "";

  return (
    <div className="min-h-screen flex flex-col bg-cream text-ink">
      <TopNav
        right={
          <>
            <PresenceBar users={presence} />
            <Link to="/" className="text-[11px] text-mute hover:text-ink ml-2">Home</Link>
            {role === "owner" && (
              <button onClick={() => setShowShare(true)} className="brut-btn ml-2">Share</button>
            )}
          </>
        }
      />

      <section className="border-b border-rule px-6 py-10">
        <div className="max-w-5xl mx-auto flex items-end justify-between gap-6">
          <div className="min-w-0">
            <div className="text-[11px] uppercase tracking-[0.18em] text-mute mb-2">
              Project · {fmtDateShort(project.createdAt)}
            </div>
            <h1 className="display text-4xl md:text-5xl truncate">{project.name}</h1>
            {project.description && (
              <p className="mt-3 text-ink-soft max-w-2xl">{project.description}</p>
            )}
          </div>
          <div className="text-right text-[11px] text-mute shrink-0">
            {clips.length} {clips.length === 1 ? "clip" : "clips"}
          </div>
        </div>
      </section>

      <main className="flex-1 max-w-5xl w-full mx-auto px-6 py-8">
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
            className={`brut-card block py-10 mb-6 text-center cursor-pointer transition border-dashed ${
              dragOver ? "bg-cream-strong border-white/20" : "hover:bg-cream-strong"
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
            <div className="flex items-center justify-center w-10 h-10 rounded-full border border-rule mx-auto mb-3 text-ink-soft">↑</div>
            <div className="text-base font-medium">Drop a clip</div>
            <div className="text-[11px] text-mute mt-1">
              MP4 · MOV · MKV · WEBM · up to 30 GB
            </div>
          </label>
        )}

        {uploading && (
          <div className="brut-card p-3 mb-6">
            <div className="text-[11px] text-mute mb-1">
              Uploading · {Math.round(uploading.progress * 100)}%
            </div>
            <div className="text-sm truncate text-ink">{uploading.name}</div>
            <div className="mt-2 h-1 rounded-full bg-cream-strong overflow-hidden">
              <div className="h-full bg-ink transition-[width]" style={{ width: `${uploading.progress * 100}%` }} />
            </div>
          </div>
        )}

        {error && (
          <div className="brut-card p-3 text-sm mb-6 text-rework flex items-center justify-between gap-3 border-amber-500/30">
            <span>{error}</span>
            <button onClick={() => setError(null)} className="text-mute hover:text-ink">✕</button>
          </div>
        )}

        {clips.length === 0 && !uploading ? (
          <div className="brut-card p-12 text-center text-mute text-sm">
            No clips yet. {role === "owner" ? "Drop one in above." : "Waiting for the owner to upload."}
          </div>
        ) : (
          <ul className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {clips.map((c) => (
              <li key={c.id}>
                <ClipCard
                  clip={c}
                  isOwner={role === "owner"}
                  onCycleStatus={() => onCycleStatus(c)}
                  onDelete={() => onDeleteClip(c)}
                />
              </li>
            ))}
          </ul>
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

function ClipCard({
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
    <div className="brut-card overflow-hidden group">
      <Link to={`/c/${clip.id}`} className="block">
        <div className="relative aspect-video bg-black flex items-center justify-center">
          {clip.videoFilename ? (
            <span className="text-[11px] text-mute group-hover:text-ink-soft transition">Play ▶</span>
          ) : (
            <span className="text-[11px] text-soft-green">Uploading…</span>
          )}
          <div className="absolute top-2 left-2">
            <WorkflowPill status={clip.workflowStatus} onChange={isOwner ? () => onCycleStatus() : undefined} />
          </div>
          {clip.videoDurationSeconds && (
            <div className="absolute bottom-2 right-2 text-[10px] font-mono bg-black/70 backdrop-blur text-ink rounded-full px-2 py-0.5 tabular">
              {fmtTime(clip.videoDurationSeconds)}
            </div>
          )}
        </div>
        <div className="p-3">
          <div className="font-medium truncate text-ink">{clip.name}</div>
          <div className="text-[11px] text-mute mt-1">
            {fmtBytes(clip.videoSize)} · {fmtDateShort(clip.createdAt)}
          </div>
        </div>
      </Link>
      {isOwner && (
        <div className="border-t border-rule px-3 py-1.5 flex items-center justify-between opacity-0 group-hover:opacity-100 transition">
          <button
            onClick={(e) => { e.preventDefault(); onCycleStatus(); }}
            className="text-[11px] text-mute hover:text-ink"
          >
            Cycle status
          </button>
          <button
            onClick={(e) => { e.preventDefault(); onDelete(); }}
            className="text-[11px] text-mute hover:text-rework"
          >
            Delete
          </button>
        </div>
      )}
    </div>
  );
}
