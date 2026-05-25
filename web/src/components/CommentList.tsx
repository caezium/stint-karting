import { useMemo, useState } from "react";
import type { Comment, PresenceUser } from "../lib/types";
import { fmtTime } from "../lib/format";

type Filter = "all" | "open" | "resolved";

export function CommentList({
  comments,
  myName,
  currentTime,
  presence,
  onSeek,
  onReply,
  onUpdate,
  onDelete,
}: {
  comments: Comment[];
  myName: string;
  currentTime: number;
  presence: PresenceUser[];
  onSeek: (t: number) => void;
  onReply: (parentId: string, body: string) => Promise<void>;
  onUpdate: (id: string, patch: { body?: string; resolved?: boolean }) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
}) {
  const [filter, setFilter] = useState<Filter>("all");
  const [filterOpen, setFilterOpen] = useState(false);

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

  const counts = {
    all: topLevel.length,
    open: topLevel.filter((c) => !c.resolved).length,
    resolved: topLevel.filter((c) => c.resolved).length,
  };

  const filterLabel = filter === "all" ? "All feedback" : filter === "open" ? "Open" : "Resolved";

  return (
    <div className="flex flex-col min-h-0 h-full">
      {/* Header — "All feedback ▾" dropdown + presence dots */}
      <div className="px-3 py-2 flex items-center justify-between relative">
        <button
          onClick={() => setFilterOpen((v) => !v)}
          className="text-[14px] text-muted-foreground hover:text-foreground transition flex items-center gap-1"
        >
          <span>{filterLabel}</span>
          <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className={`transition-transform ${filterOpen ? "rotate-180" : ""}`}>
            <path d="M3 4.5 L6 7.5 L9 4.5"/>
          </svg>
        </button>
        <PresenceDots users={presence} />

        {filterOpen && (
          <div className="absolute top-9 left-2 z-20 surface w-56 py-1 anim-fade">
            <FilterRow icon="o" label="All feedback" count={counts.all} active={filter === "all"} onClick={() => { setFilter("all"); setFilterOpen(false); }} />
            <FilterRow icon="open" label="Open" count={counts.open} active={filter === "open"} onClick={() => { setFilter("open"); setFilterOpen(false); }} />
            <FilterRow icon="check" label="Resolved" count={counts.resolved} active={filter === "resolved"} onClick={() => { setFilter("resolved"); setFilterOpen(false); }} />
          </div>
        )}
      </div>

      {/* List */}
      <div className="flex-1 overflow-y-auto px-3 pb-2">
        {filtered.length === 0 ? (
          <div className="text-center text-muted-foreground text-sm py-16">
            {filter === "open" ? "No open feedback." : filter === "resolved" ? "Nothing resolved yet." : "No feedback yet."}
          </div>
        ) : (
          <ul className="space-y-4">
            {filtered.map((c) => (
              <CommentItem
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
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function FilterRow({ icon, label, count, active, onClick }: { icon: "o" | "open" | "check"; label: string; count: number; active: boolean; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      className="w-full px-3 py-1.5 flex items-center gap-2 text-sm text-foreground hover:bg-accent transition"
    >
      <span className="w-4 h-4 flex items-center justify-center text-muted-foreground">
        {icon === "o" && <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.5"><circle cx="7" cy="7" r="5"/></svg>}
        {icon === "open" && <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.5"><circle cx="7" cy="7" r="5"/><circle cx="7" cy="7" r="1.5" fill="currentColor"/></svg>}
        {icon === "check" && <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.5"><circle cx="7" cy="7" r="5"/><path d="M5 7l1.5 1.5L9 6"/></svg>}
      </span>
      <span className="flex-1 text-left">{label}</span>
      <span className="text-[11px] tabular text-muted-foreground bg-foreground/8 rounded px-1.5">{count}</span>
      {active && <span className="text-foreground text-xs">✓</span>}
    </button>
  );
}

function PresenceDots({ users }: { users: PresenceUser[] }) {
  if (users.length === 0) return null;
  return (
    <div className="flex -space-x-1.5">
      {users.slice(0, 4).map((u, i) => {
        const initial = (u.name.trim()[0] ?? "?").toUpperCase();
        const owner = u.role === "owner";
        return (
          <span
            key={u.id}
            title={u.name}
            className={`w-6 h-6 rounded-full flex items-center justify-center text-[10px] font-medium ring-2 ring-background ${
              owner ? "bg-foreground/15 text-foreground" : "bg-foreground/8 text-muted-foreground"
            }`}
            style={{ zIndex: 4 - i }}
          >
            {initial}
          </span>
        );
      })}
    </div>
  );
}

function CommentItem({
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
  const [replyText, setReplyText] = useState("");

  const submitReply = async () => {
    const t = replyText.trim();
    if (!t) return;
    await onReply(t);
    setReplyText("");
    setReplyOpen(false);
  };

  const initial = (comment.authorName.trim()[0] ?? "?").toUpperCase();
  const isMine = comment.authorName === myName;

  return (
    <li className={`group transition ${comment.resolved ? "opacity-50" : ""}`}>
      <div className="flex items-start gap-2.5">
        <Avatar initial={initial} owner={comment.authorRole === "owner"} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 h-6">
            {comment.t !== null && (
              <button
                onClick={() => onSeek(comment.t ?? 0)}
                className={`font-mono text-[12px] tabular ${active ? "text-foreground" : "text-muted-foreground hover:text-foreground"} transition`}
                title="Jump to this time"
              >
                {fmtTime(comment.t)}
              </button>
            )}
            {/* Hover actions, right-aligned */}
            <div className="ml-auto flex items-center gap-1 opacity-0 group-hover:opacity-100 transition">
              <button
                onClick={() => onUpdate(comment.id, { resolved: !comment.resolved })}
                className={`text-[11px] px-2 py-0.5 rounded-full transition ${
                  comment.resolved
                    ? "chip chip-done"
                    : "text-muted-foreground hover:text-foreground hover:bg-foreground/8"
                }`}
                title={comment.resolved ? "Reopen" : "Mark resolved"}
              >
                {comment.resolved ? "Done ✓" : "Resolve"}
              </button>
              {isMine && (
                <button
                  onClick={async () => { if (confirm("Delete this comment?")) await onDelete(comment.id); }}
                  className="w-6 h-6 flex items-center justify-center text-muted-foreground hover:text-destructive rounded-full hover:bg-foreground/8 transition"
                  title="Delete"
                >✕</button>
              )}
            </div>
          </div>
          <div className="text-[14px] leading-snug whitespace-pre-wrap text-foreground mt-0.5">{comment.body}</div>

          {/* Replies — indented with a curved branch line */}
          {replies.length > 0 && (
            <ul className="mt-2 space-y-2">
              {replies.map((r) => (
                <ReplyItem
                  key={r.id}
                  reply={r}
                  isMine={r.authorName === myName}
                  onDelete={() => onDelete(r.id)}
                />
              ))}
            </ul>
          )}

          {/* Reply affordance — hidden until hover, like flask */}
          {!replyOpen ? (
            <button
              onClick={() => setReplyOpen(true)}
              className="mt-1.5 text-[12px] text-muted-foreground hover:text-foreground transition opacity-0 group-hover:opacity-100"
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
                  if (e.key === "Escape") { setReplyOpen(false); setReplyText(""); }
                  if ((e.metaKey || e.ctrlKey) && e.key === "Enter") { e.preventDefault(); submitReply(); }
                }}
                rows={1}
                placeholder="Reply…"
                className="bare-input text-[14px] flex-1 resize-none py-1 px-2 rounded-md bg-foreground/5"
              />
              <button onClick={submitReply} disabled={!replyText.trim()} className="pill-light !py-1 !px-3">Send</button>
            </div>
          )}
        </div>
      </div>
    </li>
  );
}

function ReplyItem({ reply, isMine, onDelete }: { reply: Comment; isMine: boolean; onDelete: () => void }) {
  const initial = (reply.authorName.trim()[0] ?? "?").toUpperCase();
  return (
    <li className="relative pl-6 group/r">
      {/* Curved branch — flask uses an L-shape SVG from the parent avatar */}
      <svg
        aria-hidden
        width="20"
        height="22"
        viewBox="0 0 20 22"
        className="absolute left-0 top-2 text-muted-foreground/40"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.25"
      >
        <path d="M2 0 V 14 a 6 6 0 0 0 6 6 H 20" strokeLinecap="round" />
      </svg>
      <div className="flex items-start gap-2">
        <Avatar initial={initial} owner={reply.authorRole === "owner"} small />
        <div className="min-w-0 flex-1">
          <div className="text-[14px] leading-snug whitespace-pre-wrap text-foreground">{reply.body}</div>
        </div>
        {isMine && (
          <button
            onClick={async () => { if (confirm("Delete reply?")) await onDelete(); }}
            className="opacity-0 group-hover/r:opacity-100 w-5 h-5 flex items-center justify-center text-muted-foreground hover:text-destructive rounded-full hover:bg-foreground/8 transition text-xs"
            title="Delete"
          >✕</button>
        )}
      </div>
    </li>
  );
}

function Avatar({ initial, owner, small }: { initial: string; owner: boolean; small?: boolean }) {
  const size = small ? "w-5 h-5 text-[9px]" : "w-6 h-6 text-[10px]";
  const cls = owner ? "bg-foreground/15 text-foreground" : "bg-foreground/8 text-muted-foreground";
  return (
    <span className={`${size} ${cls} rounded-full flex items-center justify-center font-medium shrink-0`}>
      {initial}
    </span>
  );
}
