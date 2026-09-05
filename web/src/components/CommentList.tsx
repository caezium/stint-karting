import { useMemo, useState } from "react";
import type { Comment } from "../lib/types";
import { fmtClock, fmtRelative } from "../lib/format";
import { VoicePlayback } from "./VoicePlayback";
import { api } from "../lib/api";
import { firstGrapheme, isTextComposing } from "../lib/text";

export type Filter = "all" | "open" | "resolved" | "raw" | "done" | "important";

type CommentPatch = { body?: string; resolved?: boolean; statusTag?: "done" | "important" | null };

export const filterLabels: Record<Filter, string> = {
  all: "All feedback",
  open: "Open",
  resolved: "Resolved",
  raw: "Raw Recordings",
  done: "Done",
  important: "Important",
};

export function feedbackCounts(comments: Comment[]): Record<Filter, number> {
  const top = comments.filter((c) => !c.parentCommentId);
  return {
    all: top.length,
    open: top.filter((c) => !c.resolved).length,
    resolved: top.filter((c) => c.resolved).length,
    raw: top.filter((c) => c.audio !== null).length,
    done: top.filter((c) => c.statusTag === "done").length,
    important: top.filter((c) => c.statusTag === "important").length,
  };
}

/**
 * The "All feedback ▾" filter. In flask this lives in the editor top bar
 * (top-right), not inside the comment panel — so it's a standalone control.
 */
export function FeedbackFilter({
  comments,
  filter,
  onChange,
}: {
  comments: Comment[];
  filter: Filter;
  onChange: (f: Filter) => void;
}) {
  const [open, setOpen] = useState(false);
  const counts = useMemo(() => feedbackCounts(comments), [comments]);

  const pick = (f: Filter) => { onChange(f); setOpen(false); };

  return (
    <div className="relative">
      <button
        onClick={() => setOpen((v) => !v)}
        className="flex items-center gap-1 text-[14px] text-muted-foreground hover:text-foreground transition"
      >
        <span>{filterLabels[filter]}</span>
        <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className={`transition-transform ${open ? "rotate-180" : ""}`}>
          <path d="M3 4.5 L6 7.5 L9 4.5" />
        </svg>
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-30" onClick={() => setOpen(false)} />
          <div className="absolute top-8 right-0 z-40 glass-menu w-60 py-1.5 anim-fade">
            <FilterRow icon="o" label="All feedback" count={counts.all} active={filter === "all"} onClick={() => pick("all")} />
            <FilterRow icon="open" label="Open" count={counts.open} active={filter === "open"} onClick={() => pick("open")} />
            <FilterRow icon="check" label="Resolved" count={counts.resolved} active={filter === "resolved"} onClick={() => pick("resolved")} />
            <FilterRow icon="wave" label="Raw Recordings" count={counts.raw} active={filter === "raw"} onClick={() => pick("raw")} />
            {(counts.done > 0 || counts.important > 0) && <div className="my-1 mx-2 h-px bg-foreground/10" />}
            {counts.done > 0 && (
              <FilterRow icon="done" label="Done" count={counts.done} active={filter === "done"} onClick={() => pick("done")} />
            )}
            {counts.important > 0 && (
              <FilterRow icon="important" label="Important" count={counts.important} active={filter === "important"} onClick={() => pick("important")} />
            )}
          </div>
        </>
      )}
    </div>
  );
}

export function CommentList({
  comments,
  canEdit,
  currentTime,
  filter,
  onSeek,
  onReply,
  onUpdate,
  onDelete,
}: {
  comments: Comment[];
  canEdit: (comment: Comment) => boolean;
  currentTime: number;
  filter: Filter;
  onSeek: (t: number) => void;
  onReply: (parentId: string, body: string) => Promise<void>;
  onUpdate: (id: string, patch: CommentPatch) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
}) {
  const topLevel = useMemo(
    () =>
      comments
        .filter((c) => !c.parentCommentId)
        .sort((a, b) => {
          if (a.t !== null && b.t !== null) return a.t - b.t;
          if (a.t === null) return 1;
          if (b.t === null) return -1;
          return a.createdAt.localeCompare(b.createdAt);
        }),
    [comments],
  );

  const repliesByParent = useMemo(() => {
    const m = new Map<string, Comment[]>();
    for (const c of comments) {
      if (!c.parentCommentId) continue;
      const arr = m.get(c.parentCommentId);
      if (arr) arr.push(c); else m.set(c.parentCommentId, [c]);
    }
    for (const arr of m.values()) arr.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    return m;
  }, [comments]);

  const filtered = topLevel.filter((c) => {
    if (filter === "open") return !c.resolved;
    if (filter === "resolved") return c.resolved;
    if (filter === "raw") return c.audio !== null;
    if (filter === "done") return c.statusTag === "done";
    if (filter === "important") return c.statusTag === "important";
    return true;
  });

  const activeId = useMemo(() => {
    let best: { id: string; dt: number } | null = null;
    for (const c of topLevel) {
      if (c.t === null) continue;
      const dt = Math.abs(c.t - currentTime);
      if (dt > 1.2) continue;
      if (!best || dt < best.dt) best = { id: c.id, dt };
    }
    return best?.id ?? null;
  }, [topLevel, currentTime]);

  return (
    <div className="flex-1 overflow-y-auto px-4 pt-3 pb-2 min-h-0">
      {filtered.length === 0 ? (
        <div className="text-center text-muted-foreground text-sm py-16">
          {filter === "open" ? "No open feedback." : filter === "resolved" ? "Nothing resolved yet." : "No feedback yet."}
        </div>
      ) : (
        <ul className="space-y-5">
          {filtered.map((c) => (
            <CommentThread
              key={c.id}
              comment={c}
              replies={repliesByParent.get(c.id) ?? []}
              active={c.id === activeId}
              canEdit={canEdit}
              onSeek={onSeek}
              onReply={(body) => onReply(c.id, body)}
              onUpdate={onUpdate}
              onDelete={onDelete}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

function FilterRow({ icon, label, count, active, onClick }: { icon: "o" | "open" | "check" | "wave" | "done" | "important"; label: string; count: number; active: boolean; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      className="w-full px-3 py-1.5 flex items-center gap-2 text-sm text-foreground hover:bg-foreground/8 transition"
    >
      <span className="w-4 h-4 flex items-center justify-center text-muted-foreground">
        {icon === "o" && <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.5"><circle cx="7" cy="7" r="5"/></svg>}
        {icon === "open" && <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.5"><circle cx="7" cy="7" r="5"/><circle cx="7" cy="7" r="1.5" fill="currentColor"/></svg>}
        {icon === "check" && <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.5"><circle cx="7" cy="7" r="5"/><path d="M5 7l1.5 1.5L9 6"/></svg>}
        {icon === "wave" && (
          <svg width="14" height="14" viewBox="0 0 14 14" fill="currentColor" aria-hidden>
            <rect x="2"  y="5.5" width="1" height="3"  rx="0.4"/>
            <rect x="4"  y="3"   width="1" height="8"  rx="0.4"/>
            <rect x="6"  y="4.5" width="1" height="5"  rx="0.4"/>
            <rect x="8"  y="2"   width="1" height="10" rx="0.4"/>
            <rect x="10" y="5"   width="1" height="4"  rx="0.4"/>
            <rect x="12" y="6"   width="1" height="2"  rx="0.4"/>
          </svg>
        )}
        {icon === "done" && (
          <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.5" className="text-success"><path d="M3 7l3 3 5-6" strokeLinecap="round" strokeLinejoin="round"/></svg>
        )}
        {icon === "important" && (
          <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.5" className="text-destructive"><path d="M7 2l5.5 9.5h-11z" strokeLinejoin="round"/><circle cx="7" cy="10" r="0.75" fill="currentColor"/><path d="M7 5.5v3" strokeLinecap="round"/></svg>
        )}
      </span>
      <span className="flex-1 text-left">{label}</span>
      <span className="text-[11px] tabular text-muted-foreground bg-foreground/8 rounded px-1.5">{count}</span>
      {active && <span className="text-foreground text-xs">✓</span>}
    </button>
  );
}

/**
 * One thread: parent comment with its replies rendered flat underneath,
 * connected by a single vertical line through the avatar column (flask style).
 */
function CommentThread({
  comment,
  replies,
  active,
  canEdit,
  onSeek,
  onReply,
  onUpdate,
  onDelete,
}: {
  comment: Comment;
  replies: Comment[];
  active: boolean;
  canEdit: (comment: Comment) => boolean;
  onSeek: (t: number) => void;
  onReply: (body: string) => Promise<void>;
  onUpdate: (id: string, patch: CommentPatch) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
}) {
  const [replyOpen, setReplyOpen] = useState(false);
  const [replyText, setReplyText] = useState("");
  const [replyError, setReplyError] = useState<string | null>(null);
  const [replyBusy, setReplyBusy] = useState(false);

  const submitReply = async () => {
    const t = replyText.trim();
    if (!t || replyBusy) return;
    setReplyBusy(true); setReplyError(null);
    try { await onReply(t); setReplyText(""); setReplyOpen(false); }
    catch (error) { setReplyError(error instanceof Error ? error.message : "Couldn't post reply"); }
    finally { setReplyBusy(false); }
  };

  return (
    <li className={`relative ${comment.resolved ? "opacity-50" : ""}`}>
      {/* Vertical connector that runs from the parent avatar down through the replies. */}
      {replies.length > 0 && (
        <span className="absolute left-[13.5px] top-7 bottom-3 w-px bg-foreground/12" aria-hidden />
      )}

      <CommentRow
        comment={comment}
        active={active}
        canEdit={canEdit}
        onSeek={onSeek}
        onUpdate={onUpdate}
        onDelete={onDelete}
      />

      {replies.length > 0 && (
        <div className="mt-3 space-y-3">
          {replies.map((r) => (
            <CommentRow
              key={r.id}
              comment={r}
              isReply
              active={false}
              canEdit={canEdit}
              onSeek={onSeek}
              onUpdate={onUpdate}
              onDelete={onDelete}
            />
          ))}
        </div>
      )}

      {replyError && <p role="alert" className="text-xs text-destructive">{replyError}</p>}
      {/* Reply affordance — hidden until hover */}
      <div className="pl-[38px]">
        {!replyOpen ? (
          <button
            onClick={() => setReplyOpen(true)}
            className="mt-1.5 text-[12px] text-muted-foreground hover:text-foreground transition"
          >
            Reply
          </button>
        ) : (
          <div className="mt-2 flex items-center gap-2">
            <textarea
              autoFocus
              value={replyText}
              onChange={(e) => setReplyText(e.target.value)}
              onKeyDown={(e) => {
                if (isTextComposing(e)) return;
                if (e.key === "Escape") { setReplyOpen(false); setReplyText(""); }
                if ((e.metaKey || e.ctrlKey) && e.key === "Enter") { e.preventDefault(); submitReply(); }
              }}
              rows={1}
              placeholder="Reply…"
              dir="auto"
              className="bare-input text-[14px] flex-1 resize-none py-1 px-2 rounded-md bg-foreground/5"
            />
            <button onClick={submitReply} disabled={!replyText.trim()} className="pill-light !py-1 !px-3">Send</button>
          </div>
        )}
      </div>
    </li>
  );
}

function CommentRow({
  comment,
  isReply = false,
  active,
  canEdit,
  onSeek,
  onUpdate,
  onDelete,
}: {
  comment: Comment;
  isReply?: boolean;
  active: boolean;
  canEdit: (comment: Comment) => boolean;
  onSeek: (t: number) => void;
  onUpdate: (id: string, patch: CommentPatch) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
}) {
  const isMine = canEdit(comment);
  const [error, setError] = useState<string | null>(null);
  const run = async (action: () => Promise<void>) => {
    setError(null);
    try { await action(); } catch (error) { setError(error instanceof Error ? error.message : "Couldn't update comment"); }
  };

  const cycleStatus = () => {
    const order: Array<"done" | "important" | null> = [null, "important", "done"];
    const idx = order.indexOf(comment.statusTag);
    const next = order[(idx + 1) % order.length] ?? null;
    void run(() => onUpdate(comment.id, { statusTag: next }));
  };

  return (
    <div className="group/row relative flex items-start gap-2.5">
      <Avatar initial={firstGrapheme(comment.authorName)} owner={comment.authorRole === "owner"} />
      <div className="min-w-0 flex-1">
        {/* Header: author + relative time + status + hover actions */}
        <div className="flex items-center gap-2 min-h-[20px]">
          <span dir="auto" className="text-[13px] font-medium text-foreground truncate">{comment.authorName}</span>
          <span className="text-[11px] text-muted-foreground shrink-0">{fmtRelative(comment.createdAt)}</span>
          {comment.statusTag && (
            <span className={`chip ${comment.statusTag === "done" ? "chip-done" : "chip-important"}`}>
              {comment.statusTag === "done" ? "Done" : "Important"}
            </span>
          )}
          <div className="ml-auto flex items-center gap-1 opacity-0 group-hover/row:opacity-100 transition">
            {!isReply && (
              <button
                onClick={cycleStatus}
                className="text-[11px] px-2 py-0.5 rounded-full text-muted-foreground hover:text-foreground hover:bg-foreground/8 transition"
                title={comment.statusTag === null ? "Mark Important" : comment.statusTag === "important" ? "Mark Done" : "Clear status"}
              >
                {comment.statusTag === null ? "Flag" : comment.statusTag === "important" ? "→ Done" : "Clear"}
              </button>
            )}
            {!isReply && (
              <button
                onClick={() => void run(() => onUpdate(comment.id, { resolved: !comment.resolved }))}
                className={`text-[11px] px-2 py-0.5 rounded-full transition ${
                  comment.resolved ? "chip chip-done" : "text-muted-foreground hover:text-foreground hover:bg-foreground/8"
                }`}
                title={comment.resolved ? "Reopen" : "Mark resolved"}
              >
                {comment.resolved ? "Resolved ✓" : "Resolve"}
              </button>
            )}
            {isMine && <button className="text-xs text-muted-foreground hover:text-foreground" onClick={() => { const body = prompt("Edit feedback", comment.body); if (body !== null) void run(() => onUpdate(comment.id, { body })); }}>Edit</button>}
            {isMine && (
              <button
                onClick={() => { if (confirm("Delete this comment?")) void run(() => onDelete(comment.id)); }}
                className="w-6 h-6 flex items-center justify-center text-muted-foreground hover:text-destructive rounded-full hover:bg-foreground/8 transition"
                title="Delete"
              >✕</button>
            )}
          </div>
        </div>

        {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
        {/* Voice playback (if any) */}
        {comment.audio && (
          <div className="mt-1.5">
            <VoicePlayback
              key={comment.audio.filename}
              src={`${api.commentAudioUrl(comment.clipId, comment.id)}?v=${comment.audio.filename}`}
              initialPeaks={comment.audio.peaks}
              initialDuration={comment.audio.duration}
            />
          </div>
        )}

        {/* Body (typed) or transcript (auto), with the timestamp inline as an
         * @mention (flask style). For a voice note the transcript IS the
         * written feedback, shown a touch softer than a typed comment. */}
        {(() => {
          const text = comment.body || comment.transcript || "";
          const isAuto = !comment.body && !!comment.transcript;
          if (!text && comment.t === null) return null;
          return (
            <div dir="auto" className={`text-[14px] leading-snug whitespace-pre-wrap mt-0.5 ${isAuto ? "text-foreground/85" : "text-foreground"}`}>
              {comment.t !== null && (
                <button
                  onClick={() => onSeek(comment.t ?? 0)}
                  className={`mr-1 align-baseline select-none cursor-pointer hover:underline ${active ? "text-foreground" : "text-text-secondary"}`}
                  title="Jump to this time"
                >
                  @{fmtClock(comment.t)}
                </button>
              )}
              {text}
            </div>
          );
        })()}
      </div>
    </div>
  );
}

function Avatar({ initial, owner }: { initial: string; owner: boolean }) {
  const cls = owner ? "bg-foreground/15 text-foreground" : "bg-foreground/8 text-muted-foreground";
  return (
    <span className={`w-7 h-7 ${cls} rounded-full flex items-center justify-center text-[11px] font-medium shrink-0 ring-4 ring-transparent`}>
      {initial}
    </span>
  );
}
