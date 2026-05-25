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
      // Pinned timestamps sorted by t; general (null) at end by createdAt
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
      <div className="flex items-stretch border-b-2 border-ink">
        <Tab label="OPEN" count={counts.open} active={filter === "open"} onClick={() => setFilter("open")} />
        <Tab label="RESOLVED" count={counts.resolved} active={filter === "resolved"} onClick={() => setFilter("resolved")} />
        <Tab label="ALL" count={counts.all} active={filter === "all"} onClick={() => setFilter("all")} />
      </div>
      <div className="flex-1 overflow-y-auto p-3 space-y-3">
        {filtered.length === 0 ? (
          <div className="text-center text-mute text-sm font-mono py-12">
            {filter === "open" ? "NO OPEN COMMENTS" : filter === "resolved" ? "NOTHING RESOLVED YET" : "NO COMMENTS"}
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
      className={`flex-1 px-3 py-2 text-[11px] font-mono font-bold tracking-widest border-r-2 last:border-r-0 border-ink ${
        active ? "bg-ink text-cream" : "bg-cream text-ink hover:bg-cream-soft"
      }`}
    >
      {label} <span className="ml-1 tabular">{count}</span>
    </button>
  );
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

  return (
    <div
      className={`border-2 p-3 ${active ? "border-forest bg-cream-soft" : "border-ink bg-cream"} ${
        comment.resolved ? "opacity-60" : ""
      }`}
    >
      <div className="flex items-center justify-between mb-1">
        <div className="flex items-center gap-2">
          {comment.t !== null && (
            <button
              onClick={() => onSeek(comment.t ?? 0)}
              className="font-mono tabular text-[12px] font-bold text-ink hover:text-forest"
              title="Jump to this time"
            >
              {fmtTime(comment.t)}
            </button>
          )}
          <span className="text-[10px] font-mono uppercase tracking-widest text-mute">
            {comment.authorName}
            <span className="ml-1 px-1 py-px bg-ink text-cream text-[9px]">
              {comment.authorRole === "owner" ? "OWNER" : "GUEST"}
            </span>
          </span>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => onUpdate(comment.id, { resolved: !comment.resolved })}
            className={`text-[10px] font-mono font-bold uppercase tracking-widest px-1.5 py-0.5 border-2 ${
              comment.resolved
                ? "bg-forest text-cream border-forest"
                : "bg-cream text-ink border-ink hover:bg-ink hover:text-cream"
            }`}
            title={comment.resolved ? "Reopen" : "Mark resolved"}
          >
            {comment.resolved ? "✓ RESOLVED" : "RESOLVE"}
          </button>
          {comment.authorName === myName && (
            <button
              onClick={async () => {
                if (!confirm("Delete this comment?")) return;
                await onDelete(comment.id);
              }}
              className="text-[10px] font-mono uppercase tracking-widest text-mute hover:text-ink"
              title="Delete"
            >✕</button>
          )}
        </div>
      </div>
      <div className="text-sm leading-snug whitespace-pre-wrap">{comment.body}</div>

      {replies.length > 0 && (
        <div className="mt-3 pl-4 border-l-2 border-ink space-y-2">
          {replies.map((r) => (
            <div key={r.id} className="text-sm">
              <div className="text-[10px] font-mono uppercase tracking-widest text-mute mb-0.5">
                {r.authorName}
                <span className="ml-1 px-1 py-px bg-ink text-cream text-[9px]">
                  {r.authorRole === "owner" ? "OWNER" : "GUEST"}
                </span>
                {r.authorName === myName && (
                  <button
                    onClick={async () => {
                      if (!confirm("Delete this reply?")) return;
                      await onDelete(r.id);
                    }}
                    className="ml-2 text-mute hover:text-ink"
                  >✕</button>
                )}
              </div>
              <div className="whitespace-pre-wrap">{r.body}</div>
            </div>
          ))}
        </div>
      )}

      <div className="mt-3">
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
            className="text-[11px] font-mono uppercase tracking-widest text-mute hover:text-ink"
          >
            + REPLY
          </button>
        )}
      </div>
    </div>
  );
}
