import { Link } from "react-router-dom";
import { Shell } from "../components/Shell";

export function NotFoundPage() {
  return (
    <Shell>
      <div className="flex-1 flex flex-col items-center justify-center gap-3 text-center px-6">
        <div className="display text-6xl text-ink-soft">404</div>
        <div className="text-mute text-sm">This page doesn't exist.</div>
        <Link to="/" className="brut-btn-ghost mt-2">Back home</Link>
      </div>
    </Shell>
  );
}
