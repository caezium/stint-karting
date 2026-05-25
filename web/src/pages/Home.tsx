import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Shell } from "../components/Shell";
import { api } from "../lib/api";
import type { Project } from "../lib/types";
import { fmtDateShort } from "../lib/format";

export function HomePage() {
  const nav = useNavigate();
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [creating, setCreating] = useState(false);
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
      <section className="border-b-2 border-ink bg-ink text-cream">
        <div className="max-w-6xl mx-auto px-6 py-16">
          <div className="grid md:grid-cols-2 gap-10 items-end">
            <div>
              <div className="text-[11px] font-mono uppercase tracking-widest opacity-70 mb-3">
                BRUTALIST VIDEO REVIEW · LOCAL · FREE
              </div>
              <h1 className="heading text-6xl md:text-7xl">
                LESS<br />FEATURES.<br />
                <span className="text-soft-green">NO BULL.</span>
              </h1>
            </div>
            <div className="text-sm md:text-base leading-relaxed opacity-90">
              <p className="mb-3">
                A project holds clips. Clips hold timestamped comments. Comments can be threaded
                and resolved. That's the whole product.
              </p>
              <p className="mb-3">
                Built as the lean cousin of{" "}
                <a href="https://lawn.video" className="brut-link text-soft-green" target="_blank" rel="noreferrer">lawn.video</a>{" "}
                — same shape, zero SaaS. Runs entirely on your laptop.
              </p>
            </div>
          </div>
        </div>
      </section>

      <section className="max-w-6xl mx-auto w-full px-6 py-10">
        <div className="grid md:grid-cols-[1fr_360px] gap-10">
          <div>
            <h2 className="heading text-3xl mb-4">YOUR PROJECTS</h2>
            {projects === null ? (
              <div className="text-mute font-mono text-sm">LOADING…</div>
            ) : projects.length === 0 ? (
              <div className="brut-card p-6 text-center">
                <div className="text-sm text-ink-soft">
                  No projects yet. Spin one up on the right — could be a race weekend, a single session, or a coaching channel for one driver.
                </div>
              </div>
            ) : (
              <ul className="space-y-2">
                {projects.map((p) => (
                  <li key={p.id}>
                    <Link
                      to={`/p/${p.id}`}
                      className="brut-card p-4 flex items-center justify-between gap-3 hover:bg-cream-soft transition"
                    >
                      <div className="min-w-0">
                        <div className="font-bold text-lg truncate">{p.name}</div>
                        {p.description && (
                          <div className="text-sm text-ink-soft truncate">{p.description}</div>
                        )}
                      </div>
                      <div className="text-[10px] font-mono uppercase tracking-widest text-mute">
                        {fmtDateShort(p.createdAt)}
                      </div>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <aside className="brut-card p-5 self-start sticky top-4">
            <h3 className="heading text-2xl mb-3">NEW PROJECT</h3>
            <form onSubmit={create} className="space-y-3">
              <div>
                <label className="text-[10px] font-mono uppercase tracking-widest text-mute block mb-1">
                  NAME
                </label>
                <input
                  value={name}
                  onChange={(e) => { setError(null); setName(e.target.value); }}
                  placeholder="Adams Weekend"
                  className="brut-input w-full text-sm"
                />
              </div>
              <div>
                <label className="text-[10px] font-mono uppercase tracking-widest text-mute block mb-1">
                  DESCRIPTION (OPTIONAL)
                </label>
                <textarea
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  rows={3}
                  placeholder="Saturday qualifying + Sunday race"
                  className="brut-input w-full text-sm resize-y"
                />
              </div>
              {error && (
                <div className="border-2 border-rework bg-cream p-2 text-xs text-rework font-mono">
                  {error}
                </div>
              )}
              <button type="submit" className="brut-btn w-full">CREATE</button>
            </form>
          </aside>
        </div>
      </section>
    </Shell>
  );
}
