import { useState } from "react";

export function GuestJoin({ onSubmit }: { onSubmit: (name: string) => void }) {
  const [name, setName] = useState("");
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink/80 p-4">
      <div className="brut-card w-full max-w-sm p-6">
        <div className="heading text-2xl">WELCOME</div>
        <div className="text-sm mt-1 text-ink-soft">What name should your comments be signed as?</div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const trimmed = name.trim();
            if (trimmed) onSubmit(trimmed);
          }}
          className="mt-4 space-y-3"
        >
          <input
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Coach Tom"
            className="brut-input w-full text-sm"
          />
          <button type="submit" disabled={!name.trim()} className="brut-btn w-full">
            JOIN
          </button>
        </form>
      </div>
    </div>
  );
}
