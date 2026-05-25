import { Link } from "react-router-dom";

export function NotFoundPage() {
  return (
    <div className="min-h-screen flex items-center justify-center bg-background text-foreground px-6">
      <div className="text-center">
        <div className="wordmark text-5xl text-foreground mb-2">stint</div>
        <div className="serif-italic text-2xl text-muted-foreground mb-6">Not found.</div>
        <Link to="/" className="pill-ghost">Back home</Link>
      </div>
    </div>
  );
}
