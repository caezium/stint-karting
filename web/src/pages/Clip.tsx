import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api } from "../lib/api";
import type { Clip, Project, Role, Comment, PresenceUser } from "../lib/types";
import { Player, type PlayerHandle } from "../components/Player";
import { PlayerControls } from "../components/PlayerControls";
import { Timeline } from "../components/Timeline";
import { CommentList } from "../components/CommentList";
import { CommentComposer } from "../components/Composer";
import { GuestJoin } from "../components/GuestJoin";
import { PresenceBar } from "../components/PresenceBar";
import { ShareDialog } from "../components/ShareDialog";
import { WorkflowPill } from "../components/WorkflowPill";
import { TopNav } from "../components/Shell";
import { connectWs } from "../lib/ws";

export function ClipPage() {
  const { id = "" } = useParams();
  const nav = useNavigate();

  const [clip, setClip] = useState<Clip | null>(null);
  const [project, setProject] = useState<Project | null>(null);
  const [role, setRole] = useState<Role | null>(null);
  const [comments, setComments] = useState<Comment[]>([]);
  const [presence, setPresence] = useState<PresenceUser[]>([]);
  const [needsGuestName, setNeedsGuestName] = useState(false);
  const [myName, setMyName] = useState<string>("");
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [rate, setRate] = useState(1);
  const [composerOpen, setComposerOpen] = useState(false);
  const [composerT, setComposerT] = useState<number | null>(0);
  const [showShare, setShowShare] = useState(false);
  const [showExport, setShowExport] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const playerRef = useRef<PlayerHandle>(null);

  // Read the share token from the URL OR from window's referrer-ish; we trust the cookie set on project page
  const tokenFromQuery = new URLSearchParams(location.search).get("t");

  // Load: fetch clip -> project -> comments
  useEffect(() => {
    let cancel = false;
    (async () => {
      try {
        // Fetching the clip requires auth. The cookie may not be set yet if user came directly
        // to this URL with ?t=. Claim project first via clip.projectId lookup.
        // But we can't know projectId without fetching clip. Try without t first.
        let clipRes;
        try {
          clipRes = await api.getClip(id);
        } catch {
          // Maybe URL had ?t=&project=... Try claim with whatever's in URL.
          if (!tokenFromQuery) throw new Error("No access. Open the share link from the project page.");
          // We don't know the project id yet — fall back: load anyway. This branch is unlikely
          // in practice because users land here from the project page after claiming.
          clipRes = await api.getClip(id);
        }
        if (cancel) return;
        setClip(clipRes.clip);
        const projRes = await api.getProject(clipRes.clip.projectId);
        if (cancel) return;
        setProject(projRes.project);
        setRole(projRes.role);
        if (projRes.role === "owner") setMyName("Owner");
        else {
          const stored = localStorage.getItem(`guestName:${projRes.project.id}`);
          if (stored) setMyName(stored);
          else setNeedsGuestName(true);
        }
        const c = await api.listComments(id);
        if (!cancel) setComments(c.comments);
      } catch (e) {
        setError((e as Error).message);
      }
    })();
    return () => { cancel = true; };
  }, [id, tokenFromQuery]);

  // WebSocket
  useEffect(() => {
    if (!project || !role) return;
    const ownerKey = role === "owner" ? localStorage.getItem(`owner:${project.id}`) : null;
    return connectWs(
      project.id,
      {
        name: myName || (role === "owner" ? "Owner" : "Guest"),
        ownerKey,
        shareToken: role === "guest" ? project.shareToken : null,
      },
      {
        onEvent: (e) => {
          if (e.type === "comment.created" && e.comment.clipId === id) {
            setComments((arr) => arr.some((x) => x.id === e.comment.id) ? arr : [...arr, e.comment]);
          } else if (e.type === "comment.updated" && e.comment.clipId === id) {
            setComments((arr) => arr.map((x) => (x.id === e.comment.id ? e.comment : x)));
          } else if (e.type === "comment.deleted" && e.clipId === id) {
            setComments((arr) => arr.filter((x) => x.id !== e.id));
          } else if (e.type === "clip.updated" && e.clip.id === id) {
            setClip(e.clip);
          } else if (e.type === "clip.deleted" && e.id === id) {
            nav(`/p/${project.id}`);
          } else if (e.type === "presence") {
            setPresence(e.users);
          }
        },
      },
    );
  }, [id, project, role, myName, nav]);

  const onSeek = useCallback((t: number) => playerRef.current?.seek(t), []);

  // Keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || (t?.isContentEditable ?? false)) return;
      if (composerOpen) {
        if (e.key === "Escape") setComposerOpen(false);
        return;
      }
      switch (e.key) {
        case " ":
          e.preventDefault();
          playerRef.current?.toggle();
          break;
        case "ArrowLeft":
          e.preventDefault();
          playerRef.current?.seek(Math.max(0, currentTime - (e.shiftKey ? 5 : 1 / 30)));
          break;
        case "ArrowRight":
          e.preventDefault();
          playerRef.current?.seek(Math.min(duration, currentTime + (e.shiftKey ? 5 : 1 / 30)));
          break;
        case "j": case "J":
          setRate(0.5); playerRef.current?.setRate(0.5); if (!playing) playerRef.current?.toggle();
          break;
        case "k": case "K":
          if (playing) playerRef.current?.toggle();
          break;
        case "l": case "L":
          setRate(2); playerRef.current?.setRate(2); if (!playing) playerRef.current?.toggle();
          break;
        case "n": case "N":
          e.preventDefault();
          if (playing) playerRef.current?.toggle();
          setComposerT(currentTime);
          setComposerOpen(true);
          break;
        case ",": {
          e.preventDefault();
          const prev = [...comments]
            .filter((c) => c.t !== null && !c.parentCommentId)
            .sort((a, b) => (a.t! - b.t!))
            .reverse()
            .find((c) => (c.t ?? 0) < currentTime - 0.1);
          if (prev) onSeek(prev.t ?? 0);
          break;
        }
        case ".": {
          e.preventDefault();
          const next = [...comments]
            .filter((c) => c.t !== null && !c.parentCommentId)
            .sort((a, b) => (a.t! - b.t!))
            .find((c) => (c.t ?? 0) > currentTime + 0.1);
          if (next) onSeek(next.t ?? 0);
          break;
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [composerOpen, currentTime, duration, playing, comments, onSeek]);

  const onGuestName = (name: string) => {
    if (!project) return;
    localStorage.setItem(`guestName:${project.id}`, name);
    setMyName(name);
    setNeedsGuestName(false);
  };

  const postComment = async (body: string, t: number | null, parentCommentId: string | null = null) => {
    await api.createComment(id, { t, body, authorName: myName, parentCommentId });
  };

  const updateComment = async (commentId: string, patch: { body?: string; resolved?: boolean }) => {
    await api.updateComment(id, commentId, patch);
  };
  const deleteComment = async (commentId: string) => {
    await api.deleteComment(id, commentId);
  };

  const cycleStatus = async () => {
    if (!clip || role !== "owner") return;
    const order: Clip["workflowStatus"][] = ["review", "rework", "done"];
    const next = order[(order.indexOf(clip.workflowStatus) + 1) % order.length]!;
    setClip({ ...clip, workflowStatus: next });
    try { await api.updateClip(id, { workflowStatus: next }); } catch { /* WS reconciles */ }
  };

  if (error && !clip) {
    return (
      <div className="min-h-screen bg-cream text-ink flex items-center justify-center px-6">
        <div className="text-center">
          <div className="display text-3xl mb-2">Can't open</div>
          <div className="text-mute text-sm">{error}</div>
          <button onClick={() => nav("/")} className="brut-btn mt-4">Home</button>
        </div>
      </div>
    );
  }
  if (!clip || !project) {
    return (
      <div className="min-h-screen bg-cream text-ink flex items-center justify-center text-mute text-sm">
        Loading…
      </div>
    );
  }
  if (needsGuestName) {
    return <GuestJoin onSubmit={onGuestName} />;
  }

  const videoUrl = clip.videoFilename ? api.clipVideoUrl(clip.id) : null;
  const shareUrl = project.shareToken
    ? `${location.origin}/p/${project.id}?t=${project.shareToken}`
    : "";

  return (
    <div className="h-screen flex flex-col bg-cream text-ink">
      <TopNav
        right={
          <>
            <PresenceBar users={presence} />
            <Link
              to={`/p/${project.id}`}
              className="text-[11px] text-mute hover:text-ink ml-2 max-w-[180px] truncate"
            >
              ← {project.name}
            </Link>
            <WorkflowPill status={clip.workflowStatus} onChange={role === "owner" ? cycleStatus : undefined} />
            <button onClick={() => setShowExport(true)} className="brut-btn-ghost">Export</button>
            {role === "owner" && (
              <button onClick={() => setShowShare(true)} className="brut-btn">Share</button>
            )}
          </>
        }
      />

      <div className="flex-1 grid grid-cols-1 lg:grid-cols-[1fr_400px] min-h-0">
        <div className="flex flex-col min-h-0 min-w-0 border-r border-rule">
          <div className="px-4 py-2.5 border-b border-rule flex items-baseline gap-3">
            <div className="text-[11px] uppercase tracking-[0.18em] text-mute">Clip</div>
            <div className="font-medium truncate text-ink">{clip.name}</div>
          </div>
          <div className="relative flex-1 bg-black min-h-0">
            <Player
              ref={playerRef}
              src={videoUrl}
              onTimeUpdate={setCurrentTime}
              onLoadedMetadata={setDuration}
              onPlayStateChange={setPlaying}
              onError={(m) => setError(m)}
            />
          </div>
          <Timeline duration={duration} currentTime={currentTime} comments={comments} onSeek={onSeek} />
          <PlayerControls
            currentTime={currentTime}
            duration={duration}
            playing={playing}
            rate={rate}
            onPlayPause={() => playerRef.current?.toggle()}
            onStep={(f) => playerRef.current?.seek(currentTime + f * (1 / 30))}
            onRate={(r) => { setRate(r); playerRef.current?.setRate(r); }}
            onAddComment={() => {
              if (playing) playerRef.current?.toggle();
              setComposerT(currentTime);
              setComposerOpen(true);
            }}
            canComment={true}
          />
        </div>

        <aside className="flex flex-col min-h-0 bg-cream">
          <div className="px-4 py-2.5 border-b border-rule flex items-center justify-between">
            <div className="min-w-0">
              <div className="text-[11px] uppercase tracking-[0.18em] text-mute">You</div>
              <div className="text-sm text-ink truncate">{myName}</div>
            </div>
            <button
              onClick={() => {
                setComposerT(currentTime);
                setComposerOpen(true);
              }}
              className="brut-btn !py-1 !px-3 text-xs"
              title="New comment (N)"
            >
              + Comment
            </button>
          </div>
          {composerOpen && (
            <div className="p-3 border-b border-rule">
              <CommentComposer
                t={composerT}
                myName={myName}
                onCancel={() => setComposerOpen(false)}
                onSubmit={async (body) => {
                  await postComment(body, composerT);
                  setComposerOpen(false);
                }}
                autoFocus
              />
            </div>
          )}
          <div className="flex-1 min-h-0">
            <CommentList
              comments={comments}
              myName={myName}
              currentTime={currentTime}
              onSeek={onSeek}
              onReply={(parentId, body) => postComment(body, null, parentId)}
              onUpdate={updateComment}
              onDelete={deleteComment}
            />
          </div>
        </aside>
      </div>

      {showShare && shareUrl && <ShareDialog shareUrl={shareUrl} onClose={() => setShowShare(false)} />}
      {showExport && (
        <ExportDialog clipId={clip.id} onClose={() => setShowExport(false)} />
      )}
      {error && clip && (
        <div className="fixed bottom-4 right-4 z-50 brut-card px-3 py-2 text-sm text-rework flex items-center gap-3 anim-fade shadow-2xl">
          <span>{error}</span>
          <button onClick={() => setError(null)} className="text-mute hover:text-ink">✕</button>
        </div>
      )}
    </div>
  );
}

function ExportDialog({ clipId, onClose }: { clipId: string; onClose: () => void }) {
  const [includeResolved, setIncludeResolved] = useState(false);
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <div className="brut-card w-full max-w-md anim-fade" onClick={(e) => e.stopPropagation()}>
        <div className="px-5 py-4 border-b border-rule">
          <div className="display text-xl">Export</div>
          <div className="text-[12px] text-mute mt-0.5">
            Carry the comments back to your editor.
          </div>
        </div>
        <div className="p-5 space-y-4">
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={includeResolved}
              onChange={(e) => setIncludeResolved(e.target.checked)}
              className="w-4 h-4 accent-forest"
            />
            <span>Include resolved comments</span>
          </label>
          <div className="grid grid-cols-1 gap-2">
            <ExportLink href={api.fcpxmlUrl(clipId, includeResolved)} title="FCPXML" sub="Final Cut Pro · Resolve · Premiere (via XML import)" />
            <ExportLink href={api.csvUrl(clipId, includeResolved)} title="Premiere CSV" sub="Premiere Pro marker import" />
            <ExportLink href={api.txtUrl(clipId, includeResolved)} title="Plain text" sub="Threaded dump" />
          </div>
        </div>
      </div>
    </div>
  );
}

function ExportLink({ href, title, sub }: { href: string; title: string; sub: string }) {
  return (
    <a
      href={href}
      download
      className="brut-card px-3 py-2.5 flex items-center justify-between gap-3 hover:bg-cream-strong group"
    >
      <div className="min-w-0">
        <div className="text-sm font-medium text-ink">{title}</div>
        <div className="text-[11px] text-mute truncate">{sub}</div>
      </div>
      <span className="text-[11px] text-mute group-hover:text-ink shrink-0">Download ↓</span>
    </a>
  );
}
