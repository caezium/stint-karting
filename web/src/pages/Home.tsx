import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api } from "../lib/api";
import type { Project } from "../lib/types";
import { fmtDateShort } from "../lib/format";
import { isTextComposing } from "../lib/text";

/**
 * Flask-style dashboard:
 *  - Left rail with workspace nav (here: just "Your projects" since stint has
 *    no team/workspace concept yet).
 *  - Right main area with centered serif "stint" wordmark + italic welcome,
 *    a big rounded-3xl "Create a project" card, then a list of existing
 *    projects below.
 */

export function HomePage() {
  const nav = useNavigate();
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const filtered = projects?.filter((project) => project.name.toLocaleLowerCase().includes(query.toLocaleLowerCase())) ?? null;

  const load = () => {
    setError(null);
    void api.listMyProjects()
      .then((r) => setProjects(r.projects))
      .catch((error: unknown) => setError(error instanceof Error ? error.message : "Couldn't load projects"));
  };
  useEffect(load, []);

  return (
    <div className="min-h-screen flex flex-col bg-background text-foreground">
      <div className="flex-1 grid grid-cols-1 lg:grid-cols-[260px_1fr] min-h-0">
        <Sidebar projects={filtered} query={query} onQuery={setQuery} />
        <main className="overflow-y-auto px-6 pb-12">
          <div className="max-w-3xl mx-auto pt-12 pb-8 text-center">
            <div className="wordmark text-[72px] text-foreground leading-none">stint</div>
            <div className="serif-italic text-3xl text-foreground mt-3">Welcome back.</div>
          </div>

          <div className="max-w-3xl mx-auto">
            <CreateProjectCard onCreate={(id) => nav(`/p/${id}`)} />

            {error ? <div role="alert" className="mt-6 text-destructive">{error} <button onClick={load} className="pill-ghost">Retry</button></div> : projects === null ? (
              <div className="mt-10 text-muted-foreground text-sm text-center">Loading…</div>
            ) : projects.length > 0 ? (
              <>
                <div className="mt-10 mb-3 flex items-center gap-1.5 text-[14px] text-muted-foreground">
                  <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden>
                    <circle cx="7" cy="7" r="5"/><path d="M7 4v3l2 1" strokeLinecap="round"/>
                  </svg>
                  Your projects
                </div>
                <ul className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                  {filtered?.map((p) => <ProjectTile key={p.id} project={p} />)}
                </ul>
              </>
            ) : null}
          </div>
        </main>
      </div>
    </div>
  );
}

function Sidebar({ projects, query, onQuery }: { projects: Project[] | null; query: string; onQuery: (value: string) => void }) {
  return (
    <aside className="hidden lg:flex flex-col gap-2 border-r border-border min-h-0 px-3 py-4">
      <div className="px-2 flex items-center justify-between mb-1">
        <span className="wordmark text-[20px] text-foreground">stint</span>
        <Link to="/" title="Home" className="icon-btn !w-7 !h-7">
          <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"><path d="M7 2 v 10 M 2 7 h 10"/></svg>
        </Link>
      </div>
      <div className="relative px-2">
        <svg className="absolute left-4 top-1/2 -translate-y-1/2 text-muted-foreground" width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden><circle cx="6" cy="6" r="4"/><path d="m9 9 3 3" strokeLinecap="round"/></svg>
        <input
          value={query}
          onChange={(event) => onQuery(event.target.value)}
          aria-label="Search projects"
          placeholder="Search"
          dir="auto"
          className="w-full bg-transparent border border-transparent hover:border-border focus:border-border rounded-md py-1.5 pl-7 pr-2 text-[13px] text-foreground placeholder:text-muted-foreground outline-none transition"
        />
      </div>
      <nav className="mt-2 flex flex-col gap-0.5 px-1">
        <SidebarHeading label="Projects" />
        {projects === null ? (
          <div className="px-2 py-1 text-[13px] text-muted-foreground">Loading…</div>
        ) : projects.length === 0 ? (
          <div className="px-2 py-1 text-[13px] text-muted-foreground">No projects yet</div>
        ) : (
          projects.map((p) => (
            <Link
              key={p.id}
              to={`/p/${p.id}`}
              className="flex items-center gap-2 px-2 py-1.5 rounded-md text-[14px] text-muted-foreground hover:text-foreground hover:bg-foreground/5 transition"
            >
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                <path d="M2 4.5a1 1 0 0 1 1-1h3l1.5 1.5H13a1 1 0 0 1 1 1V12a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1z"/>
              </svg>
              <span dir="auto" className="truncate">{p.name}</span>
            </Link>
          ))
        )}
      </nav>
    </aside>
  );
}

function SidebarHeading({ label }: { label: string }) {
  return (
    <div className="px-2 pt-2 pb-1 text-[11px] uppercase tracking-wider text-muted-foreground">{label}</div>
  );
}

function CreateProjectCard({ onCreate }: { onCreate: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const ref = useRef<HTMLInputElement>(null);

  const create = async () => {
    if (!name.trim()) { setErr("Give it a name."); return; }
    setBusy(true); setErr(null);
    try {
      const r = await api.createProject({ name: name.trim(), description: null });
      onCreate(r.project.id);
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  };

  if (!open) {
    return (
      <button
        onClick={() => { setOpen(true); setTimeout(() => ref.current?.focus(), 50); }}
        className="asset-card w-full flex flex-col items-center justify-center py-9 hover:bg-foreground/[0.06] transition cursor-pointer"
      >
        <span className="w-10 h-10 rounded-full border border-foreground/15 flex items-center justify-center text-muted-foreground mb-2">
          <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
            <path d="M9 3 v 12 M 3 9 h 12"/>
          </svg>
        </span>
        <span className="text-[14px] text-muted-foreground">Create a project</span>
      </button>
    );
  }

  return (
    <div className="asset-card px-6 py-5">
      <div className="serif-italic text-xl text-foreground mb-3">New project</div>
      <div className="flex items-center gap-2">
        <input
          ref={ref}
          value={name}
          onChange={(e) => { setErr(null); setName(e.target.value); }}
          onKeyDown={(e) => {
            if (isTextComposing(e)) return;
            if (e.key === "Enter") create();
            if (e.key === "Escape") setOpen(false);
          }}
          placeholder="Adams Weekend"
          dir="auto"
          className="bare-input bg-foreground/5 border border-border rounded-md px-3 py-1.5 text-[14px]"
        />
        <button onClick={create} disabled={busy || !name.trim()} className="pill-light">
          {busy ? "…" : "Create"}
        </button>
        <button onClick={() => setOpen(false)} className="pill-ghost">Cancel</button>
      </div>
      {err && <div className="mt-2 text-[12px] text-destructive">{err}</div>}
    </div>
  );
}

function ProjectTile({ project }: { project: Project }) {
  return (
    <li>
      <Link
        to={`/p/${project.id}`}
        className="block rounded-2xl overflow-hidden bg-foreground/5 hover:bg-foreground/8 transition border border-border/60 group"
      >
        <div className="aspect-video flex items-center justify-center text-muted-foreground text-[12px] group-hover:text-foreground transition">
          <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M3 5 a 1 1 0 0 1 1 -1 h 4 l 2 2 h 7 a 1 1 0 0 1 1 1 v 8 a 1 1 0 0 1 -1 1 H 4 a 1 1 0 0 1 -1 -1 z"/>
          </svg>
        </div>
        <div className="px-3 py-2 text-[13px] flex items-center justify-between">
          <span dir="auto" className="text-foreground truncate">{project.name}</span>
          <span className="text-muted-foreground text-[11px] shrink-0 ml-2">{fmtDateShort(project.createdAt)}</span>
        </div>
      </Link>
    </li>
  );
}
