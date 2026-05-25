import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Shell } from "../components/Shell";
import { api } from "../lib/api";
import type { Project } from "../lib/types";
import { fmtDateShort } from "../lib/format";

export function HomePage() {
  const nav = useNavigate();
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.listMyProjects()
      .then((r) => setProjects(r.projects))
      .catch(() => setProjects([]));
  }, []);

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError("Give it a name.");
      return;
    }
    try {
      const r = await api.createProject({ name: name.trim(), description: description.trim() || null });
      try { localStorage.setItem(`owner:${r.project.id}`, r.ownerKey); } catch { /* noop */ }
      nav(`/p/${r.project.id}`);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <Shell>
      {/* Centered serif hero — flask-style "welcome back" energy */}
      <section className="px-6 pt-20 pb-14 text-center">
        <div className="wordmark text-6xl md:text-7xl text-ink">stint</div>
        <p className="display text-2xl md:text-3xl text-ink-soft mt-4 max-w-2xl mx-auto">
          Pin a thought to the frame. Share the link. That's the whole product.
        </p>
        <p className="text-sm text-mute mt-3 max-w-xl mx-auto">
          A local-first cousin of{" "}
          <a href="https://lawn.video" className="brut-link" target="_blank" rel="noreferrer">lawn.video</a>.
          Zero SaaS, lives on your laptop.
        </p>
      </section>

      <section className="max-w-5xl mx-auto w-full px-6 pb-16">
        <div className="grid md:grid-cols-[1fr_360px] gap-8">
          {/* Projects column */}
          <div>
            <h2 className="text-[11px] uppercase tracking-[0.18em] text-mute mb-3">Your projects</h2>
            {projects === null ? (
              <div className="text-mute text-sm">Loading…</div>
            ) : projects.length === 0 ? (
              <div className="brut-card p-8 text-center text-ink-soft text-sm">
                No projects yet. Spin one up on the right — a race weekend, a single session, or a coaching channel for one driver.
              </div>
            ) : (
              <ul className="space-y-2">
                {projects.map((p) => (
                  <li key={p.id}>
                    <Link
                      to={`/p/${p.id}`}
                      className="brut-card px-4 py-3.5 flex items-center justify-between gap-3 hover:bg-cream-strong transition"
                    >
                      <div className="min-w-0">
                        <div className="font-medium text-base truncate text-ink">{p.name}</div>
                        {p.description && (
                          <div className="text-sm text-ink-soft truncate mt-0.5">{p.description}</div>
                        )}
                      </div>
                      <div className="text-[11px] text-mute font-mono shrink-0">
                        {fmtDateShort(p.createdAt)}
                      </div>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* New project card */}
          <aside className="brut-card p-5 self-start sticky top-20">
            <h3 className="text-[11px] uppercase tracking-[0.18em] text-mute mb-4">New project</h3>
            <form onSubmit={create} className="space-y-3">
              <div>
                <label className="text-[11px] text-mute block mb-1.5">Name</label>
                <input
                  value={name}
                  onChange={(e) => { setError(null); setName(e.target.value); }}
                  placeholder="Adams Weekend"
                  className="brut-input text-sm"
                />
              </div>
              <div>
                <label className="text-[11px] text-mute block mb-1.5">Description <span className="text-mute/60">— optional</span></label>
                <textarea
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  rows={3}
                  placeholder="Saturday qualifying + Sunday race"
                  className="brut-input text-sm resize-y"
                />
              </div>
              {error && (
                <div className="text-xs text-rework">{error}</div>
              )}
              <button type="submit" className="brut-btn w-full">Create project</button>
            </form>
          </aside>
        </div>
      </section>
    </Shell>
  );
}
