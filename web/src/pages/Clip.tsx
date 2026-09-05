import { VideoAttachment } from "../components/VideoAttachment";
import { preference, savePreference } from "../lib/preferences";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { api } from "../lib/api";
import type { Clip, Project, Role, Comment, PresenceUser, Lap, Chapter } from "../lib/types";
import { Player, type PlayerHandle } from "../components/Player";
import { CommentList, FeedbackFilter, type Filter } from "../components/CommentList";
import { CommentComposer } from "../components/Composer";
import { GuestJoin } from "../components/GuestJoin";
import { ShareMenu } from "../components/ShareMenu";
import { PresenceBar } from "../components/PresenceBar";
import { Breadcrumb } from "../components/Shell";
import { DataPanel } from "../components/DataPanel";
import { LapsPanel } from "../components/LapsPanel";
import { TrackMap } from "../components/TrackMap";
import { SideRail, type RailTab } from "../components/SideRail";
import { toVideoLaps, prevLapStart, nextLapStart } from "../lib/laps";
import { useTelemetry } from "../lib/useTelemetry";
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
  const [actorId, setActorId] = useState("");
  const [currentTime, setCurrentTime] = useState(0);
  const [videoDuration, setVideoDuration] = useState(0);
  const [composerOpen, setComposerOpen] = useState(false);
  const [focusRequest, setFocusRequest] = useState(0);
  const [composerT, setComposerT] = useState<number | null>(null);
  const [showExport, setShowExport] = useState(false);
  const [filter, setFilter] = useState<Filter>("all");
  const [error, setError] = useState<string | null>(null);
  const [laps, setLaps] = useState<Lap[]>([]);
  const [chapters, setChapters] = useState<Chapter[]>([]);
  const [tab, setTab] = useState<RailTab>("notes");
  const [referenceLapId, setReferenceLapId] = useState<string | null>(null);

  const revision = useRef(0);
  const playerRef = useRef<PlayerHandle>(null);
  const tokenFromQuery = new URLSearchParams(location.search).get("t");

  // One telemetry parse, shared by the data panel and the track map.
  const { parsed, loading: telemetryLoading, error: telemetryError } = useTelemetry(clip);

  // Laps arrive in data time; everything downstream wants video time.
  const videoLaps = useMemo(
    () => toVideoLaps(laps, clip?.data?.syncOffsetSeconds ?? 0),
    [laps, clip?.data?.syncOffsetSeconds],
  );

  const applySnapshot = useCallback((snapshot: Awaited<ReturnType<typeof api.getClipWorkspace>>) => {
    setClip(snapshot.clip); setProject(snapshot.project); setRole(snapshot.role); setActorId(snapshot.actorId);
    setComments(snapshot.comments); setLaps(snapshot.laps); setChapters(snapshot.chapters);
    const name = snapshot.role === "owner" ? "Owner" : preference(`guestName:${snapshot.project.id}`);
    setMyName(name ?? ""); setNeedsGuestName(!name); setError(null);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    api.getClipWorkspace(id, tokenFromQuery, controller.signal).then(applySnapshot).catch((error: unknown) => {
      if (!controller.signal.aborted) setError(error instanceof Error ? error.message : "Couldn't open clip");
    });
    return () => controller.abort();
  }, [id, tokenFromQuery, applySnapshot]);

  useEffect(() => {
    if (!project || !role) return;
    const controller = new AbortController();
    const refresh = async () => {
      try {
        while (!controller.signal.aborted) {
          const version = revision.current;
          const snapshot = await api.getClipWorkspace(id, null, controller.signal);
          if (controller.signal.aborted) return;
          if (version !== revision.current) continue;
          applySnapshot(snapshot); return;
        }
      } catch (error) { if (!controller.signal.aborted) setError(error instanceof Error ? error.message : "Couldn't refresh clip"); }
    };
    const close = connectWs(project.id, { name: myName || (role === "owner" ? "Owner" : "Guest") }, {
      onOpen: () => { void refresh(); },
      onEvent: (e) => {
        if (e.type === "presence") { setPresence(e.users); return; }
        revision.current++;
        if ((e.type === "comment.created" || e.type === "comment.updated") && e.comment.clipId === id) {
          setComments((rows) => [...rows.filter((row) => row.id !== e.comment.id), e.comment]);
        } else if (e.type === "comment.deleted" && e.clipId === id) {
          setComments((rows) => rows.filter((row) => row.id !== e.id && row.parentCommentId !== e.id));
        } else if (e.type === "clip.updated" && e.clip.id === id) setClip(e.clip);
        else if (e.type === "laps.changed" && e.clipId === id) setLaps(e.laps);
        else if (e.type === "chapters.changed" && e.clipId === id) setChapters(e.chapters);
        else if (e.type === "project.updated") setProject((previous) => previous ? { ...previous, ...e.project } : previous);
        else if (e.type === "clip.deleted" && e.id === id) nav(`/p/${project.id}`);
      },
    });
    return () => { controller.abort(); close(); };
  }, [id, project?.id, role, myName, nav, applySnapshot]);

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

  // --- Laps + chapters -----------------------------------------------------

  const markLap = useCallback(async () => {
    try {
      const r = await api.markLap(id, playerRef.current?.el?.currentTime ?? currentTime);
      setLaps(r.laps);
      setTab("laps");
    } catch (e) {
      setError((e as Error).message);
    }
  }, [id, currentTime]);

  const detectLaps = useCallback(async () => {
    try {
      const r = await api.detectLaps(id);
      setLaps(r.laps);
      setTab("laps");
    } catch (e) {
      setError((e as Error).message);
    }
  }, [id]);

  const deleteLap = useCallback(async (lapId: string) => {
    try {
      const r = await api.deleteLap(id, lapId);
      setLaps(r.laps);
      setReferenceLapId((cur) => (cur === lapId ? null : cur));
    } catch (e) {
      setError((e as Error).message);
    }
  }, [id]);

  const clearLaps = useCallback(async () => {
    if (!confirm("Delete every lap on this clip?")) return;
    try {
      const r = await api.clearLaps(id);
      setLaps(r.laps);
      setReferenceLapId(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [id]);

  const addChapter = useCallback(async () => {
    const title = prompt("Chapter name");
    if (!title) return;
    // Default to a 30s block from here, clamped to the video, then let the user
    // drag the edges later. A sensible default beats a two-field dialog.
    const start = currentTime;
    const end = Math.min(videoDuration || start + 30, start + 30);
    if (end <= start) {
      setError("Not enough video left for a chapter here.");
      return;
    }
    try {
      const r = await api.createChapter(id, { title, startT: start, endT: end });
      setChapters(r.chapters);
      setTab("laps");
    } catch (e) {
      setError((e as Error).message);
    }
  }, [id, currentTime, videoDuration]);

  const deleteChapter = useCallback(async (chapterId: string) => {
    try {
      const r = await api.deleteChapter(id, chapterId);
      setChapters(r.chapters);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [id]);

  const beginNote = useCallback((at?: number) => {
    const time = at ?? playerRef.current?.el?.currentTime ?? currentTime;
    playerRef.current?.el?.pause();
    setTab("notes"); setComposerT(time); setComposerOpen(true); setFocusRequest((value) => value + 1);
  }, [currentTime]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.isComposing) return;
      const t = e.target as HTMLElement | null;
      if (t?.closest("button, a, select")) return;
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
        beginNote();
      }
      // L marks a lap here — the Ctrl+L of LapInsight, minus the modifier since
      // the browser owns Ctrl+L (the address bar).
      else if ((e.key === "l" || e.key === "L") && !e.metaKey && !e.ctrlKey) {
        if (role !== "owner") return;
        e.preventDefault();
        void markLap();
      }
      // [ and ] step lap to lap.
      else if (e.key === "[") {
        e.preventDefault();
        const target = prevLapStart(videoLaps, currentTime);
        if (target !== null) playerRef.current?.seek(target);
      } else if (e.key === "]") {
        e.preventDefault();
        const target = nextLapStart(videoLaps, currentTime);
        if (target !== null) playerRef.current?.seek(target);
      }
      // , and . step a frame, matching every NLE.
      else if (e.key === ",") {
        e.preventDefault();
        if (clip?.videoFrameRate) { playerRef.current?.el?.pause(); playerRef.current?.seek(Math.max(0, (playerRef.current?.el?.currentTime ?? currentTime) - clip.videoFrameRate.denominator / clip.videoFrameRate.numerator)); }
      } else if (e.key === ".") {
        e.preventDefault();
        if (clip?.videoFrameRate) { playerRef.current?.el?.pause(); playerRef.current?.seek((playerRef.current?.el?.currentTime ?? currentTime) + clip.videoFrameRate.denominator / clip.videoFrameRate.numerator); }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [composerOpen, currentTime, role, markLap, videoLaps, beginNote, clip?.videoFrameRate]);

  const onGuestName = (name: string) => {
    if (!project) return;
    savePreference(`guestName:${project.id}`, name);
    setMyName(name);
    setNeedsGuestName(false);
  };

  const postComment = async (body: string, t: number | null, parentCommentId: string | null = null) => {
    const r = await api.createComment(id, { t, body, authorName: myName, parentCommentId });
    revision.current++;
    setComments((rows) => [...rows.filter((c) => c.id !== r.comment.id), r.comment]);
  };
  const postVoiceComment = async (
    body: string,
    t: number | null,
    voice: { blob: Blob; mime: string; durationMs: number; peaks: number[]; transcript?: string },
  ) => {
    const r = await api.createVoiceComment(id, { t, body, authorName: myName }, voice.blob, voice.durationMs / 1000, voice.peaks, voice.transcript);
    revision.current++;
    setComments((rows) => [...rows.filter((c) => c.id !== r.comment.id), r.comment]);
  };
  const updateComment = async (
    commentId: string,
    patch: { body?: string; resolved?: boolean; statusTag?: "done" | "important" | null },
  ) => {
    const r = await api.updateComment(id, commentId, patch);
    revision.current++;
    setComments((rows) => rows.map((c) => c.id === r.comment.id ? r.comment : c));
  };
  const deleteComment = async (commentId: string) => {
    const r = await api.deleteComment(id, commentId);
    revision.current++;
    setComments((rows) => rows.filter((c) => !r.deletedIds.includes(c.id)));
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

  const videoUrl = clip.videoAvailable ? `${api.clipVideoUrl(clip.id)}?v=${clip.videoFilename}` : null;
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
          {tab === "notes" && (
            <FeedbackFilter comments={comments} filter={filter} onChange={setFilter} />
          )}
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

      {/* Main: player + data on left, rail-driven panel on right */}
      <div className="flex-1 grid grid-cols-1 lg:grid-cols-[1fr_432px] min-h-0 px-3 pb-3 pt-1 gap-3">
        {/* Left column: stacked player (rounded) + data panel beneath */}
        <div className="flex flex-col min-h-0 min-w-0 gap-2">
        <div className="relative flex-1 min-h-0 rounded-xl overflow-hidden bg-black">
          {role === "owner" && <VideoAttachment clip={clip} onUpdated={setClip} onError={setError} />}
          {!clip.videoAvailable && clip.videoFilename && <div className="absolute bottom-3 left-3 z-30 text-sm text-warning">The saved video file is missing. Your annotations are still here.</div>}
          <Player
            ref={playerRef}
            src={videoUrl}
            frameRate={clip.videoFrameRate}
            comments={comments}
            laps={videoLaps}
            chapters={chapters}
            onTimeUpdate={setCurrentTime}
            onLoadedMetadata={setVideoDuration}
            onError={(m) => setError(m)}
            onAddComment={beginNote}
          />
        </div>
        {/* Data panel — collapsible, sits below the player */}
        <div className="rounded-xl overflow-hidden border border-border bg-background shrink-0 max-h-[55%] overflow-y-auto">
          <DataPanel
            clip={clip}
            parsed={parsed}
            loading={telemetryLoading}
            currentTime={currentTime}
            duration={videoDuration}
            isOwner={role === "owner"}
            comments={comments}
            laps={videoLaps}
            referenceLapId={referenceLapId}
            onSeek={onSeek}
            onClipUpdated={setClip}
          />
        </div>
        </div>

        {/* Right: the vertical tab spine plus whichever panel it selects.
          * LapInsight's LAPS / LAYOUTS / NOTES rail, in flask's frosted card. */}
        <aside className="flex min-h-0 gap-1.5 anim-entrance-right">
          <SideRail
            active={tab}
            onChange={setTab}
            counts={{
              laps: videoLaps.length,
              notes: comments.filter((c) => !c.parentCommentId && !c.resolved).length,
            }}
          />
          <div className="glass-panel flex flex-col min-h-0 flex-1 overflow-hidden">
            {tab === "notes" && (
              <>
                <CommentList
                  comments={comments}
                  canEdit={(c) => role === "owner" || c.authorId === actorId}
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
                    focusRequest={focusRequest}
                    onCancel={() => setComposerOpen(false)}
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
              </>
            )}
            {tab === "laps" && (
              <LapsPanel
                laps={videoLaps}
                chapters={chapters}
                currentTime={currentTime}
                isOwner={role === "owner"}
                referenceLapId={referenceLapId}
                hasTelemetry={Boolean(clip.data)}
                onSeek={onSeek}
                onSetReference={setReferenceLapId}
                onMarkLap={markLap}
                onDeleteLap={deleteLap}
                onDetectLaps={detectLaps}
                onClearLaps={clearLaps}
                onAddChapter={addChapter}
                onDeleteChapter={deleteChapter}
              />
            )}
            {tab === "map" && (
              <TrackMap
                parsed={parsed}
                offset={clip.data?.syncOffsetSeconds ?? 0}
                currentTime={currentTime}
                laps={videoLaps}
                isolateLapId={referenceLapId}
                onSeek={onSeek}
              />
            )}
          </div>
        </aside>
      </div>

      {showExport && <ExportDialog clipId={clip.id} onClose={() => setShowExport(false)} />}
      {(error || telemetryError) && clip && (
        <div className="fixed bottom-4 right-4 z-50 surface px-3 py-2 text-sm text-destructive flex items-center gap-3 anim-fade">
          <span role="alert">{error || telemetryError}</span>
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
