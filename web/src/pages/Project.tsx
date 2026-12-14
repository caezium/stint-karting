import { useLiveSnapshot } from "../lib/useLiveSnapshot";
import { preference, savePreference } from "../lib/preferences";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { api } from "../lib/api";
import type { Project, Clip, Role } from "../lib/types";
import { fmtTime } from "../lib/format";
import { ShareDialog } from "../components/ShareDialog";
import { GuestJoin } from "../components/GuestJoin";
import { firstGrapheme } from "../lib/text";
import { connectWs } from "../lib/ws";

export function ProjectPage() {
  const { id = "" } = useParams();
  const [params] = useSearchParams();
  const tokenFromUrl = params.get("t");
  const nav = useNavigate();

  const [project, setProject] = useState<Project | null>(null);
  const [role, setRole] = useState<Role | null>(null);
  const [clips, setClips] = useState<Clip[]>([]);
  const [needsGuestName, setNeedsGuestName] = useState(false);
  const [myName, setMyName] = useState("");
  const [showShare, setShowShare] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [uploading, setUploading] = useState<{ name: string; progress: number } | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [query, setQuery] = useState("");
  const nameInSession = useRef("");
  const fileInputRef = useRef<HTMLInputElement>(null);

  const loadSnapshot = useCallback(async (signal: AbortSignal) => {
    const project = await api.getProject(id, tokenFromUrl, signal);
    const { clips } = await api.listClips(id, signal);
    return { ...project, clips };
  }, [id, tokenFromUrl]);
  const applySnapshot = useCallback((snapshot: Awaited<ReturnType<typeof loadSnapshot>>) => {
    setProject(snapshot.project); setRole(snapshot.role); setClips(snapshot.clips);
    const name = snapshot.role === "owner" ? "Owner" : nameInSession.current || preference(`guestName:${id}`);
    nameInSession.current = name ?? "";
    setMyName(name ?? ""); setNeedsGuestName(!name); setError(null);
  }, [id]);
  const { refresh, invalidate, reconcile } = useLiveSnapshot(loadSnapshot, applySnapshot, setError);
  useEffect(() => { void refresh(); }, [refresh]);

  useEffect(() => {
    if (!project || !role) return;
    const close = connectWs(
      id,
      {
        name: myName || (role === "owner" ? "Owner" : "Guest"),
      },
      {
        onOpen: () => { void refresh(); },
        onEvent: (e) => {
          if (e.type !== "presence") invalidate();
          if (e.type === "clip.created") {
            setClips((arr) => (arr.some((x) => x.id === e.clip.id) ? arr : [...arr, e.clip]).sort(byOrder));
          } else if (e.type === "clip.updated") {
            setClips((arr) => arr.map((x) => (x.id === e.clip.id ? e.clip : x)).sort(byOrder));
          } else if (e.type === "clip.deleted") {
            setClips((arr) => arr.filter((x) => x.id !== e.id));
          } else if (e.type === "project.updated") {
            setProject((p) => (p ? { ...p, ...(e.project as Partial<Project>) } : p));
          } else if (e.type === "project.deleted") {
            nav("/");
          }
        },
      },
    );
    return close;
  }, [id, project?.id, role, myName, refresh, invalidate, nav]);

  const onGuestName = (name: string) => {
    savePreference(`guestName:${id}`, name);
    nameInSession.current = name;
    setMyName(name);
    setNeedsGuestName(false);
  };

  const onAddFile = useCallback(
    async (file: File) => {
      if (uploading) return;
      setError(null);
      setUploading({ name: file.name, progress: 0 });
      try {
        const created = await api.createClip(id, { name: file.name.replace(/\.[^.]+$/, "") });
        reconcile();
        await api.uploadClipVideo(created.clip.id, file, undefined, (pct) =>
          setUploading({ name: file.name, progress: pct }),
        );
        nav(`/c/${created.clip.id}`);
      } catch (e) {
        setError((e as Error).message);
      } finally {
        setUploading(null);
      }
    },
    [id, nav, uploading, reconcile],
  );

  const onDeleteClip = async (clip: Clip) => {
    if (!confirm(`Delete "${clip.name}"?`)) return;
    try { await api.deleteClip(clip.id); reconcile(); }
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
    <div className="min-h-dvh flex flex-col md:h-dvh md:flex-row md:overflow-hidden bg-background text-foreground">
      {/* ---------------- Sidebar ---------------- */}
      <aside className="order-2 md:order-none md:w-64 shrink-0 border-t md:border-t-0 md:border-r border-border flex flex-col md:h-full">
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

        <div className="flex flex-wrap items-center justify-between gap-2 px-2.5">
          <Link to="/" className="pill-ghost"><span aria-hidden="true">←</span> Projects</Link>
          {isOwner && shareUrl && <button onClick={() => setShowShare(true)} className="pill-ghost">Share project</button>}
        </div>

        {/* search */}
        <div className="px-2.5 mt-2">
          <div className="relative">
            <svg className="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none" width="13" height="13" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden><circle cx="6" cy="6" r="4"/><path d="m9 9 3 3" strokeLinecap="round"/></svg>
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              type="search"
              aria-label="Search clips"
              placeholder="Search clips"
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

          <SectionLabel>Clips</SectionLabel>
          {visibleClips.length === 0 ? (
            <div className="px-2 py-2 text-[13px] text-muted-foreground">
              {query ? "No clips match your search." : "No clips yet."}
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

      </aside>

      <main className="flex-1 min-w-0 overflow-y-auto px-5 py-8 md:px-12 md:py-14">
        <div className="mx-auto max-w-3xl space-y-6">
          <h1 className="text-3xl font-semibold text-balance break-words">{project.name}</h1>
          {isOwner && (
            <section className="rounded-xl border border-border bg-secondary/35 p-5 sm:p-7">
              <h2 className="text-xl font-medium">Coaching workspace</h2>
              <p className="mt-2 max-w-lg text-muted-foreground text-pretty">Open onboard footage from the SD card, compare laps, and save debrief notes.</p>
              <Link to={`/p/${id}/sessions`} className="pill-light mt-5">Open coaching workspace <span aria-hidden="true">→</span></Link>
            </section>
          )}
          {isOwner ? (
            <section
              onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
              onDragLeave={() => setDragOver(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragOver(false);
                const f = e.dataTransfer.files?.[0];
                if (f && !uploading) void onAddFile(f);
              }}
              className={`rounded-xl border border-dashed p-5 sm:p-7 ${dragOver ? "border-foreground bg-secondary" : "border-border"}`}
            >
              <h2 className="text-base font-medium">Share a clip for review</h2>
              <p className="mt-1 text-muted-foreground">Drop a video here or choose a file to copy into this project.</p>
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
              <button type="button" className="pill-ghost mt-4" disabled={!!uploading} onClick={() => fileInputRef.current?.click()}>
                <svg aria-hidden="true" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M8 11V3m0 0L5 6m3-3 3 3M3 13h10"/></svg>
                Upload clip
              </button>
            </section>
          ) : (
            <p className="text-muted-foreground">{clips.length > 0 ? "Choose a clip to review." : "Waiting for the owner to add a clip."}</p>
          )}

          {uploading && (
            <div role="status" className="rounded-lg border border-border px-4 py-3">
              <div className="flex items-center justify-between text-[11px] text-muted-foreground mb-1">
                <span>Uploading</span>
                <span className="tabular">{Math.round(uploading.progress * 100)}%</span>
              </div>
              <div dir="auto" className="text-sm truncate text-foreground">{uploading.name}</div>
              <progress className="mt-2 block h-2 w-full accent-foreground" aria-label="Upload progress" value={uploading.progress} max={1} />
            </div>
          )}

          {error && (
            <div role="alert" className="rounded-lg border border-border px-4 py-3 text-sm text-red-300 flex items-center justify-between gap-3">
              <span>{error}</span>
              <button onClick={() => setError(null)} className="pill-ghost">Dismiss</button>
            </div>
          )}
        </div>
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
        className={`w-full flex items-center gap-2.5 px-2 py-1.5 rounded-lg hover:bg-foreground/[0.06] text-left ${onDelete ? "pr-10" : ""}`}
      >
        <span className="w-9 h-6 rounded-[5px] bg-black/60 ring-1 ring-foreground/10 flex items-center justify-center shrink-0 overflow-hidden">
          {clip.videoAvailable ? (
            <svg aria-hidden="true" width="11" height="11" viewBox="0 0 12 12" fill="currentColor" className="text-muted-foreground"><path d="M4 3 L9 6 L4 9 Z"/></svg>
          ) : (
            <span className="text-muted-foreground" role="img" aria-label="Video unavailable">–</span>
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
          className="absolute right-1 top-1/2 -translate-y-1/2 size-8 rounded-md flex items-center justify-center text-muted-foreground hover:text-red-300 hover:bg-foreground/8"
          aria-label={`Delete clip ${clip.name}`}
          title="Delete clip"
        >✕</button>
      )}
    </div>
  );
}
