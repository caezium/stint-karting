import { Link } from "react-router-dom";
import { Shell } from "../components/Shell";

export function NotFoundPage() {
  return (
    <Shell>
      <div className="flex-1 flex flex-col items-center justify-center gap-4">
        <div className="heading text-8xl">404</div>
        <Link to="/" className="brut-link text-sm font-mono uppercase tracking-widest">BACK HOME</Link>
      </div>
    </Shell>
  );
}
