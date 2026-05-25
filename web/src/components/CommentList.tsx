import { useMemo, useState } from "react";
import type { Comment } from "../lib/types";
import { fmtTime } from "../lib/format";
import { CommentComposer } from "./Composer";

type Filter = "open" | "resolved" | "all";

export function CommentList({
  comments,
  myName,
  currentTime,
  onSeek,
  onReply,
  onUpdate,
  onDelete,
}: {
  comments: Comment[];
  myName: string;
  currentTime: number;
  onSeek: (t: number) => void;
  onReply: (parentId: string, body: string) => Promise<void>;
  onUpdate: (id: string, patch: { body?: string; resolved?: boolean }) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
}) {
  const [filter, setFilter] = useState<Filter>("open");

  const topLevel = useMemo(
    () => comments.filter((c) => !c.parentCommentId).sort((a, b) => {
      if (a.t !== null && b.t !== null) return a.t - b.t;
      if (a.t === null && b.t !== null) return 1;
      if (a.t !== null && b.t === null) return -1;
      return a.createdAt.localeCompare(b.createdAt);
    }),
    [comments],
  );

  const repliesByParent = useMemo(() => {
    const m = new Map<string, Comment[]>();
    for (const c of comments) {
      if (!c.parentCommentId) continue;
      if (!m.has(c.parentCommentId)) m.set(c.parentCommentId, []);
      m.get(c.parentCommentId)!.push(c);
    }
    for (const arr of m.values()) arr.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    return m;
  }, [comments]);

  const filtered = topLevel.filter((c) => {
    if (filter === "open") return !c.resolved;
    if (filter === "resolved") return c.resolved;
    return true;
  });

  const counts = {
    all: topLevel.length,
    open: topLevel.filter((c) => !c.resolved).length,
    resolved: topLevel.filter((c) => c.resolved).length,
  };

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
    <div className="flex flex-col h-full bg-cream">
      <div className="flex items-center gap-1 px-3 py-2 border-b border-rule">
        <Tab label="Open" count={counts.open} active={filter === "open"} onClick={() => setFilter("open")} />
        <Tab label="Resolved" count={counts.resolved} active={filter === "resolved"} onClick={() => setFilter("resolved")} />
        <Tab label="All" count={counts.all} active={filter === "all"} onClick={() => setFilter("all")} />
      </div>
      <div className="flex-1 overflow-y-auto px-2 py-2 space-y-1">
        {filtered.length === 0 ? (
          <div className="text-center text-mute text-sm py-16">
            {filter === "open" ? "No open comments." : filter === "resolved" ? "Nothing resolved yet." : "No comments."}
          </div>
        ) : (
          filtered.map((c) => (
            <CommentNode
              key={c.id}
              comment={c}
              replies={repliesByParent.get(c.id) ?? []}
              active={c.id === activeId}
              myName={myName}
              onSeek={onSeek}
              onReply={(body) => onReply(c.id, body)}
              onUpdate={onUpdate}
              onDelete={onDelete}
            />
          ))
        )}
      </div>
    </div>
  );
}

function Tab({ label, count, active, onClick }: { label: string; count: number; active: boolean; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      className={`px-3 py-1 text-xs font-medium rounded-full transition ${
        active ? "bg-cream-strong text-ink" : "text-mute hover:text-ink-soft"
      }`}
    >
      {label}
      <span className={`ml-1.5 text-[10px] tabular ${active ? "text-ink-soft" : "text-mute"}`}>{count}</span>
    </button>
  );
}

function initial(name: string) {
  return (name.trim()[0] ?? "?").toUpperCase();
}

function CommentNode({
  comment,
  replies,
  active,
  myName,
  onSeek,
  onReply,
  onUpdate,
  onDelete,
}: {
  comment: Comment;
  replies: Comment[];
  active: boolean;
  myName: string;
  onSeek: (t: number) => void;
  onReply: (body: string) => Promise<void>;
  onUpdate: (id: string, patch: { body?: string; resolved?: boolean }) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
}) {
  const [replyOpen, setReplyOpen] = useState(false);
  const isOwner = comment.authorRole === "owner";

  return (
    <div
      className={`group rounded-xl px-3 py-2.5 transition ${
        active ? "bg-cream-strong ring-1 ring-white/10" : "hover:bg-cream-soft"
      } ${comment.resolved ? "opacity-50" : ""}`}
    >
      {/* Header row */}
      <div className="flex items-center gap-2">
        {/* Avatar */}
        <span
          className={`w-6 h-6 shrink-0 rounded-full flex items-center justify-center text-[10px] font-semibold ${
            isOwner ? "bg-soft-green/20 text-soft-green" : "bg-white/8 text-ink-soft"
          }`}
        >
          {initial(comment.authorName)}
        </span>
        {/* Timestamp + author */}
        <div className="min-w-0 flex items-center gap-2 flex-1">
          {comment.t !== null && (
            <button
              onClick={() => onSeek(comment.t ?? 0)}
              className="font-mono tabular text-[11px] text-ink hover:text-soft-green shrink-0"
              title="Jump to this time"
            >
              {fmtTime(comment.t)}
            </button>
          )}
          <span className="text-xs text-ink-soft truncate">{comment.authorName}</span>
          {isOwner && <span className="chip chip-owner shrink-0">owner</span>}
        </div>
        {/* Hover actions */}
        <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition shrink-0">
          <button
            onClick={() => onUpdate(comment.id, { resolved: !comment.resolved })}
            className={`text-[11px] px-2 py-0.5 rounded-full border transition ${
              comment.resolved
                ? "bg-soft-green/20 text-soft-green border-soft-green/30"
                : "border-rule text-mute hover:text-ink hover:border-white/20"
            }`}
            title={comment.resolved ? "Reopen" : "Mark resolved"}
          >
            {comment.resolved ? "✓ Resolved" : "Resolve"}
          </button>
          {comment.authorName === myName && (
            <button
              onClick={async () => {
                if (!confirm("Delete this comment?")) return;
                await onDelete(comment.id);
              }}
              className="text-[12px] w-6 h-6 flex items-center justify-center rounded-full text-mute hover:text-rework hover:bg-white/5"
              title="Delete"
            >✕</button>
          )}
        </div>
      </div>

      {/* Body */}
      <div className="text-sm leading-snug whitespace-pre-wrap mt-1.5 ml-8 text-ink">{comment.body}</div>

      {/* Replies */}
      {replies.length > 0 && (
        <div className="mt-2 ml-8 pl-3 border-l border-rule space-y-2">
          {replies.map((r) => {
            const rIsOwner = r.authorRole === "owner";
            return (
              <div key={r.id} className="text-sm group/reply">
                <div className="flex items-center gap-2 mb-0.5">
                  <span
                    className={`w-5 h-5 shrink-0 rounded-full flex items-center justify-center text-[9px] font-semibold ${
                      rIsOwner ? "bg-soft-green/20 text-soft-green" : "bg-white/8 text-ink-soft"
                    }`}
                  >
                    {initial(r.authorName)}
                  </span>
                  <span className="text-xs text-ink-soft truncate">{r.authorName}</span>
                  {rIsOwner && <span className="chip chip-owner">owner</span>}
                  {r.authorName === myName && (
                    <button
                      onClick={async () => {
                        if (!confirm("Delete this reply?")) return;
                        await onDelete(r.id);
                      }}
                      className="ml-auto text-mute hover:text-rework text-[12px] opacity-0 group-hover/reply:opacity-100 transition"
                      title="Delete"
                    >✕</button>
                  )}
                </div>
                <div className="whitespace-pre-wrap ml-7 text-ink-soft">{r.body}</div>
              </div>
            );
          })}
        </div>
      )}

      {/* Reply affordance — keep hidden by default to stay minimal, flask-style */}
      <div className="mt-2 ml-8">
        {replyOpen ? (
          <CommentComposer
            t={null}
            myName={myName}
            placeholder="Reply…"
            onCancel={() => setReplyOpen(false)}
            onSubmit={async (body) => {
              await onReply(body);
              setReplyOpen(false);
            }}
          />
        ) : (
          <button
            onClick={() => setReplyOpen(true)}
            className="text-[11px] text-mute hover:text-ink-soft opacity-0 group-hover:opacity-100 transition"
          >
            + Reply
          </button>
        )}
      </div>
    </div>
  );
}
