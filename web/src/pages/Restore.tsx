import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api } from "../lib/api";

export function RestorePage() {
  const { id = "" } = useParams();
  const nav = useNavigate();
  const key = useRef(new URLSearchParams(location.hash.slice(1)).get("key"));
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    // Fragments never reach the server; immediately remove the secret from history.
    history.replaceState(null, "", location.pathname);
    let cancelled = false;
    if (!key.current) { setError("This recovery link has no access key. Generate a new link with the local access command."); return; }
    api.restoreOwner(id, key.current).then(() => { if (!cancelled) nav(`/p/${id}`, { replace: true }); }).catch((error: unknown) => {
      if (!cancelled) setError(error instanceof Error ? error.message : "Couldn't restore access");
    });
    return () => { cancelled = true; };
  }, [id, nav]);
  return <main className="min-h-screen grid place-content-center gap-4 px-6 text-center">
    <p role={error ? "alert" : "status"}>{error ?? "Restoring owner access…"}</p>
    {error && <Link to="/" className="pill-light">Home</Link>}
  </main>;
}
