import type { PresenceUser } from "../lib/types";

export function PresenceBar({ users }: { users: PresenceUser[] }) {
  if (users.length === 0) return null;
  return (
    <div className="flex items-center gap-1.5">
      {users.slice(0, 5).map((u) => {
        const initial = u.name.trim()[0]?.toUpperCase() ?? "?";
        const ownerStyle = u.role === "owner";
        return (
          <span
            key={u.id}
            title={`${u.name} (${u.role})`}
            className={`w-6 h-6 flex items-center justify-center text-[11px] font-mono font-bold border-2 border-ink ${
              ownerStyle ? "bg-ink text-cream" : "bg-soft-green text-ink"
            }`}
          >
            {initial}
          </span>
        );
      })}
      {users.length > 5 && (
        <span className="text-[11px] font-mono text-mute">+{users.length - 5}</span>
      )}
      <span className="ml-1 text-[10px] font-mono uppercase tracking-widest text-mute">
        {users.length} · <span className="text-forest">LIVE</span>
      </span>
    </div>
  );
}
