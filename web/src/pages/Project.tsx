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
            <div className="heading text-4xl mb-2">CAN'T OPEN</div>
            <div className="text-mute font-mono text-sm">{error}</div>
            <button onClick={() => nav("/")} className="brut-btn mt-4">HOME</button>
          </div>
        </div>
      </Shell>
    );
  }
  if (!project) {
    return (
      <Shell>
        <div className="flex-1 flex items-center justify-center text-mute font-mono text-sm">LOADING…</div>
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
            <Link to="/" className="text-[11px] font-mono uppercase tracking-widest text-mute hover:text-ink ml-2">HOME</Link>
            {role === "owner" && (
              <button onClick={() => setShowShare(true)} className="brut-btn ml-2">SHARE</button>
            )}
          </>
        }
      />

      <section className="border-b-2 border-ink px-6 py-8">
        <div className="max-w-6xl mx-auto flex items-end justify-between gap-6">
          <div className="min-w-0">
            <div className="text-[10px] font-mono uppercase tracking-widest text-mute mb-1">
              PROJECT · {fmtDateShort(project.createdAt)}
            </div>
            <h1 className="heading text-5xl md:text-6xl truncate">{project.name}</h1>
            {project.description && (
              <p className="mt-3 text-ink-soft max-w-2xl">{project.description}</p>
            )}
          </div>
          <div className="text-right text-[11px] font-mono uppercase tracking-widest text-mute shrink-0">
            {clips.length} {clips.length === 1 ? "CLIP" : "CLIPS"}
          </div>
        </div>
      </section>

      <main className="flex-1 max-w-6xl w-full mx-auto px-6 py-8">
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
            className={`block border-2 border-dashed border-ink p-6 mb-6 text-center cursor-pointer transition ${
              dragOver ? "bg-cream-soft" : "bg-cream hover:bg-cream-soft"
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
            <div className="heading text-xl">DROP A CLIP</div>
            <div className="text-[11px] font-mono uppercase tracking-widest text-mute mt-1">
              MP4 · MOV · MKV · WEBM · UP TO 30 GB
            </div>
          </label>
        )}

        {uploading && (
          <div className="brut-card p-3 mb-6">
            <div className="text-[11px] font-mono uppercase tracking-widest text-mute mb-1">
              UPLOADING · {Math.round(uploading.progress * 100)}%
            </div>
            <div className="text-sm truncate">{uploading.name}</div>
            <div className="mt-2 h-1.5 border border-ink overflow-hidden">
              <div className="h-full bg-ink transition-[width]" style={{ width: `${uploading.progress * 100}%` }} />
            </div>
          </div>
        )}

        {error && (
          <div className="border-2 border-rework bg-cream p-3 text-sm mb-6 font-mono text-rework flex items-center justify-between gap-3">
            <span>{error}</span>
            <button onClick={() => setError(null)} className="text-mute hover:text-ink">✕</button>
          </div>
        )}

        {clips.length === 0 && !uploading ? (
          <div className="brut-card p-10 text-center text-mute font-mono text-sm">
            NO CLIPS YET. {role === "owner" ? "DROP ONE IN ABOVE." : "WAITING FOR THE OWNER TO UPLOAD."}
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
        <div className="relative aspect-video bg-ink text-cream flex items-center justify-center border-b-2 border-ink">
          {clip.videoFilename ? (
            <span className="font-mono text-[11px] tracking-widest opacity-70">PLAY ▶</span>
          ) : (
            <span className="font-mono text-[11px] tracking-widest text-soft-green">UPLOADING…</span>
          )}
          <div className="absolute top-2 left-2">
            <WorkflowPill status={clip.workflowStatus} onChange={isOwner ? () => onCycleStatus() : undefined} />
          </div>
          {clip.videoDurationSeconds && (
            <div className="absolute bottom-2 right-2 font-mono text-[10px] bg-ink text-cream px-1 py-px tabular">
              {fmtTime(clip.videoDurationSeconds)}
            </div>
          )}
        </div>
        <div className="p-3">
          <div className="font-bold truncate">{clip.name}</div>
          <div className="text-[11px] font-mono uppercase tracking-widest text-mute mt-1">
            {fmtBytes(clip.videoSize)} · {fmtDateShort(clip.createdAt)}
          </div>
        </div>
      </Link>
      {isOwner && (
        <div className="border-t-2 border-ink px-3 py-2 flex items-center justify-between">
          <button
            onClick={(e) => { e.preventDefault(); onCycleStatus(); }}
            className="text-[10px] font-mono uppercase tracking-widest text-mute hover:text-ink"
          >
            CYCLE STATUS
          </button>
          <button
            onClick={(e) => { e.preventDefault(); onDelete(); }}
            className="text-[10px] font-mono uppercase tracking-widest text-mute hover:text-rework"
          >
            DELETE
          </button>
        </div>
      )}
    </div>
  );
}
