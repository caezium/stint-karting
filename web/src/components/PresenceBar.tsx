import type { PresenceUser } from "../lib/types";

export function PresenceBar({ users }: { users: PresenceUser[] }) {
  if (users.length === 0) return null;
  return (
    <div className="flex items-center gap-1.5">
      <div className="flex -space-x-1">
        {users.slice(0, 5).map((u, i) => {
          const initial = u.name.trim()[0]?.toUpperCase() ?? "?";
          const owner = u.role === "owner";
          return (
            <span
              key={u.id}
              title={`${u.name} (${u.role})`}
              className={`w-6 h-6 rounded-full flex items-center justify-center text-[10px] font-semibold ring-2 ring-cream ${
                owner ? "bg-soft-green/20 text-soft-green" : "bg-white/10 text-ink-soft"
              }`}
              style={{ zIndex: 5 - i }}
            >
              {initial}
            </span>
          );
        })}
      </div>
      {users.length > 5 && (
        <span className="text-[11px] text-mute">+{users.length - 5}</span>
      )}
      <span className="ml-0.5 text-[11px] text-mute flex items-center gap-1">
        <span className="w-1.5 h-1.5 rounded-full bg-soft-green animate-pulse" aria-hidden />
        live
      </span>
    </div>
  );
}
