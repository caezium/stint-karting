import { useState } from "react";

export function GuestJoin({ onSubmit }: { onSubmit: (name: string) => void }) {
  const [name, setName] = useState("");
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-background p-4">
      <div className="w-full max-w-sm text-center">
        <div className="wordmark text-5xl text-foreground mb-2">stint</div>
        <div className="serif-italic text-2xl text-muted-foreground mb-8">Welcome.</div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const trimmed = name.trim();
            if (trimmed) onSubmit(trimmed);
          }}
          className="space-y-3"
        >
          <input
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="What's your name?"
            dir="auto"
            className="w-full bg-foreground/5 border border-border rounded-full px-4 py-2 text-[14px] text-center text-foreground placeholder:text-muted-foreground outline-none focus:border-foreground/30 transition"
          />
          <button type="submit" disabled={!name.trim()} className="pill-light w-full justify-center">
            Join session
          </button>
        </form>
        <p className="text-[11px] text-muted-foreground mt-6">
          Your name appears on comments. This browser remembers your name and guest access.
        </p>
      </div>
    </div>
  );
}
