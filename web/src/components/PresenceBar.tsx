import type { PresenceUser } from "../lib/types";
import { firstGrapheme } from "../lib/text";

/** Compact avatar stack used in top bars. Inline-style version lives inside CommentList. */
export function PresenceBar({ users }: { users: PresenceUser[] }) {
  if (users.length === 0) return null;
  return (
    <div className="flex items-center gap-1.5">
      <div className="flex -space-x-1.5">
        {users.slice(0, 5).map((u, i) => {
          const initial = firstGrapheme(u.name);
          const owner = u.role === "owner";
          return (
            <span
              key={u.id}
              title={`${u.name} (${u.role})`}
              className={`w-6 h-6 rounded-full flex items-center justify-center text-[10px] font-medium ring-2 ring-background ${
                owner ? "bg-foreground/15 text-foreground" : "bg-foreground/8 text-muted-foreground"
              }`}
              style={{ zIndex: 5 - i }}
            >
              {initial}
            </span>
          );
        })}
      </div>
      {users.length > 5 && <span className="text-[11px] text-muted-foreground">+{users.length - 5}</span>}
    </div>
  );
}
