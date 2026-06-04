import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api } from "../lib/api";
import type { Clip, Project, Role, Comment, PresenceUser } from "../lib/types";
import { Player, type PlayerHandle } from "../components/Player";
import { CommentList, FeedbackFilter, type Filter } from "../components/CommentList";
import { CommentComposer } from "../components/Composer";
import { GuestJoin } from "../components/GuestJoin";
import { ShareMenu } from "../components/ShareMenu";
import { PresenceBar } from "../components/PresenceBar";
import { Breadcrumb } from "../components/Shell";
import { DataPanel } from "../components/DataPanel";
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
  const [myName, setMyName] = useState("");
  const [currentTime, setCurrentTime] = useState(0);
  const [videoDuration, setVideoDuration] = useState(0);
  const [composerOpen, setComposerOpen] = useState(false);
  const [composerT, setComposerT] = useState<number | null>(null);
  const [showExport, setShowExport] = useState(false);
  const [filter, setFilter] = useState<Filter>("all");
  const [error, setError] = useState<string | null>(null);

  const playerRef = useRef<PlayerHandle>(null);
  const tokenFromQuery = new URLSearchParams(location.search).get("t");

  useEffect(() => {
    let cancel = false;
    (async () => {
      try {
        const clipRes = await api.getClip(id);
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
            setComments((arr) => (arr.some((x) => x.id === e.comment.id) ? arr : [...arr, e.comment]));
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

  // Remember opened clips for the dashboard's "Last Opened" rail.
  useEffect(() => {
    if (!clip || !project) return;
    try {
      const key = `recent:${project.id}`;
      const prev = JSON.parse(localStorage.getItem(key) || "[]") as string[];
      const next = [clip.id, ...prev.filter((x) => x !== clip.id)].slice(0, 6);
      localStorage.setItem(key, JSON.stringify(next));
    } catch { /* noop */ }
  }, [clip?.id, project?.id]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || (t?.isContentEditable ?? false)) return;
      if (composerOpen) {
        if (e.key === "Escape") setComposerOpen(false);
        return;
      }
      if (e.key === " ") { e.preventDefault(); playerRef.current?.toggle(); }
      else if (e.key === "ArrowLeft") { e.preventDefault(); playerRef.current?.seek(Math.max(0, currentTime - 5)); }
      else if (e.key === "ArrowRight") { e.preventDefault(); playerRef.current?.seek(currentTime + 5); }
      else if (e.key === "n" || e.key === "N") {
        e.preventDefault();
        setComposerT(currentTime);
        setComposerOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [composerOpen, currentTime]);

  const onGuestName = (name: string) => {
    if (!project) return;
    localStorage.setItem(`guestName:${project.id}`, name);
    setMyName(name);
    setNeedsGuestName(false);
  };

  const postComment = async (body: string, t: number | null, parentCommentId: string | null = null) => {
    await api.createComment(id, { t, body, authorName: myName, parentCommentId });
  };
  const postVoiceComment = async (
    body: string,
    t: number | null,
    voice: { blob: Blob; mime: string; durationMs: number; peaks: number[]; transcript?: string },
  ) => {
    // 1. Create the comment with hasAudio:true so the server holds the broadcast
    //    until the audio lands. 2. Upload the audio (+ transcript). The server
    //    emits comment.created after the upload completes.
    const r = await api.createComment(id, {
      t,
      body,
      authorName: myName,
      parentCommentId: null,
      hasAudio: true,
    });
    await api.uploadCommentAudio(
      id,
      r.comment.id,
      voice.blob,
      voice.durationMs / 1000,
      voice.peaks,
      voice.transcript,
    );
  };
  const updateComment = async (
    commentId: string,
    patch: { body?: string; resolved?: boolean; statusTag?: "done" | "important" | null },
  ) => {
    await api.updateComment(id, commentId, patch);
  };
  const deleteComment = async (commentId: string) => {
    await api.deleteComment(id, commentId);
  };

  if (error && !clip) {
    return (
      <div className="min-h-screen bg-background text-foreground flex items-center justify-center px-6">
        <div className="text-center">
          <div className="serif-italic text-3xl mb-2">Can't open this clip</div>
          <div className="text-muted-foreground text-sm">{error}</div>
          <button onClick={() => nav("/")} className="pill-light mt-4">Home</button>
        </div>
      </div>
    );
  }
  if (!clip || !project) {
    return (
      <div className="min-h-screen bg-background text-foreground flex items-center justify-center text-muted-foreground text-sm">
        Loading…
      </div>
    );
  }
  if (needsGuestName) return <GuestJoin onSubmit={onGuestName} />;

  const videoUrl = clip.videoFilename ? api.clipVideoUrl(clip.id) : null;
  const shareUrl = project.shareToken ? `${location.origin}/p/${project.id}?t=${project.shareToken}` : "";

  return (
    <div className="h-screen flex flex-col bg-background text-foreground">
      {/* Top bar — flask wordmark + breadcrumb + Share */}
      <header className="flex items-center justify-between px-4 h-14 shrink-0">
        <Breadcrumb
          items={[
            { kind: "wordmark", label: "stint", to: "/" },
            { kind: "slash" },
            { kind: "icon-text", icon: "folder", label: project.name, to: `/p/${project.id}` },
            { kind: "slash" },
            { kind: "text", label: clip.name },
            { kind: "lozenge", label: "v1" },
          ]}
        />
        <div className="flex items-center gap-3">
          <PresenceBar users={presence} />
          <FeedbackFilter comments={comments} filter={filter} onChange={setFilter} />
          {role === "owner" ? (
            <ShareMenu
              shareUrl={shareUrl}
              videoUrl={videoUrl}
              downloadName={`${clip.name}.mp4`}
              projectName={project.name}
              onMore={() => setShowExport(true)}
            />
          ) : (
            <button onClick={() => setShowExport(true)} className="pill-ghost">Export</button>
          )}
          <button
            onClick={() => setShowExport(true)}
            className="icon-btn"
            title="Export markers"
            aria-label="Export markers"
          >
            <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
              <path d="M6.5 9.5 9.5 6.5M7 4.5 8 3.5a2.5 2.5 0 0 1 3.5 3.5l-1 1M9 11.5 8 12.5a2.5 2.5 0 0 1-3.5-3.5l1-1" />
            </svg>
          </button>
        </div>
      </header>

      {/* Main: player + data on left, feedback panel on right */}
      <div className="flex-1 grid grid-cols-1 lg:grid-cols-[1fr_432px] min-h-0 px-3 pb-3 pt-1 gap-3">
        {/* Left column: stacked player (rounded) + data panel beneath */}
        <div className="flex flex-col min-h-0 min-w-0 gap-2">
        <div className="relative flex-1 min-h-0 rounded-xl overflow-hidden bg-black">
          <Player
            ref={playerRef}
            src={videoUrl}
            comments={comments}
            onTimeUpdate={setCurrentTime}
            onLoadedMetadata={setVideoDuration}
            onError={(m) => setError(m)}
            onAddComment={(at) => {
              setComposerT(at);
              setComposerOpen(true);
            }}
          />
        </div>
        {/* Data panel — collapsible, sits below the player */}
        <div className="rounded-xl overflow-hidden border border-border bg-background shrink-0 max-h-[55%] overflow-y-auto">
          <DataPanel
            clip={clip}
            currentTime={currentTime}
            duration={videoDuration}
            isOwner={role === "owner"}
            comments={comments}
            onSeek={onSeek}
            onClipUpdated={setClip}
          />
        </div>
        </div>

        {/* Feedback panel — flask's floating frosted card */}
        <aside className="flex flex-col min-h-0 anim-entrance-right">
          <div className="glass-panel flex flex-col min-h-0 flex-1 overflow-hidden">
            <CommentList
              comments={comments}
              myName={myName}
              currentTime={currentTime}
              filter={filter}
              onSeek={onSeek}
              onReply={(parentId, body) => postComment(body, null, parentId)}
              onUpdate={updateComment}
              onDelete={deleteComment}
            />
            {/* Composer footer — flask's record-first prompt */}
            <div className="shrink-0 p-3 pt-2.5 border-t border-foreground/8">
              <CommentComposer
                t={composerOpen && composerT !== null ? composerT : currentTime}
                myName={myName}
                alwaysOn
                onSubmit={async (body, atT) => {
                  await postComment(body, atT);
                  setComposerOpen(false);
                }}
                onVoiceSubmit={async (body, atT, voice) => {
                  await postVoiceComment(body, atT, voice);
                  setComposerOpen(false);
                }}
              />
            </div>
          </div>
        </aside>
      </div>

      {showExport && <ExportDialog clipId={clip.id} onClose={() => setShowExport(false)} />}
      {error && clip && (
        <div className="fixed bottom-4 right-4 z-50 surface px-3 py-2 text-sm text-destructive flex items-center gap-3 anim-fade">
          <span>{error}</span>
          <button onClick={() => setError(null)} className="text-muted-foreground hover:text-foreground">✕</button>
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
      <div className="surface w-full max-w-md anim-fade" onClick={(e) => e.stopPropagation()}>
        <div className="px-5 py-4 border-b border-border">
          <div className="serif-italic text-2xl text-foreground">Export</div>
          <div className="text-[12px] text-muted-foreground mt-0.5">
            Carry the comments back to your editor.
          </div>
        </div>
        <div className="p-5 space-y-4">
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={includeResolved}
              onChange={(e) => setIncludeResolved(e.target.checked)}
              className="w-4 h-4 accent-foreground"
            />
            <span>Include resolved comments</span>
          </label>
          <div className="grid grid-cols-1 gap-2">
            <ExportLink href={api.fcpxmlUrl(clipId, includeResolved)} title="FCPXML" sub="Final Cut Pro · Resolve · Premiere XML" />
            <ExportLink href={api.csvUrl(clipId, includeResolved)} title="Premiere CSV" sub="Marker import" />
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
      className="px-3 py-2.5 rounded-lg border border-border hover:bg-accent transition flex items-center justify-between gap-3 group"
    >
      <div className="min-w-0">
        <div className="text-sm font-medium text-foreground">{title}</div>
        <div className="text-[11px] text-muted-foreground truncate">{sub}</div>
      </div>
      <span className="text-[11px] text-muted-foreground group-hover:text-foreground shrink-0">Download ↓</span>
    </a>
  );
}
