import { useState } from "react";

export function GuestJoin({ onSubmit }: { onSubmit: (name: string) => void }) {
  const [name, setName] = useState("");
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-cream p-4">
      <div className="w-full max-w-sm text-center">
        <div className="wordmark text-5xl text-ink mb-1">stint</div>
        <div className="display text-xl text-ink-soft mb-6">Welcome.</div>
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
            className="brut-input text-sm text-center"
          />
          <button type="submit" disabled={!name.trim()} className="brut-btn w-full">
            Join session
          </button>
        </form>
        <p className="text-[11px] text-mute mt-6">
          Your name shows up next to comments you post. Nothing else is stored.
        </p>
      </div>
    </div>
  );
}
