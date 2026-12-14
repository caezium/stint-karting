import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api } from "../lib/api";
import type { Project } from "../lib/types";
import { fmtDateShort } from "../lib/format";
import { isTextComposing } from "../lib/text";

export function HomePage() {
  const navigate = useNavigate();
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const search = query.trim().toLocaleLowerCase();
  const filtered = projects?.filter((project) => project.name.toLocaleLowerCase().includes(search)) ?? [];

  const load = () => {
    setError(null);
    void api.listMyProjects()
      .then((result) => setProjects(result.projects))
      .catch((cause: unknown) => setError(cause instanceof Error ? cause.message : "Couldn't load projects"));
  };
  useEffect(load, []);

  return (
    <div className="min-h-dvh bg-background text-foreground">
      <header className="border-b border-border">
        <div className="mx-auto max-w-4xl px-5 py-4 sm:px-8">
          <span className="wordmark text-2xl">stint</span>
        </div>
      </header>
      <main className="mx-auto max-w-4xl space-y-6 px-5 py-8 sm:px-8 sm:py-12">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-3xl font-semibold">Projects</h1>
            <p className="mt-1 text-muted-foreground">Sessions, onboard footage, and clip reviews.</p>
          </div>
          <CreateProjectForm onCreate={(id) => navigate(`/p/${id}`)} />
        </div>
        {error ? (
          <div role="alert" className="rounded-lg border border-border p-4 text-red-300">
            {error} <button type="button" className="pill-ghost" onClick={load}>Retry</button>
          </div>
        ) : projects === null ? (
          <p role="status" className="text-muted-foreground">Loading projects…</p>
        ) : projects.length === 0 ? (
          <p className="rounded-lg border border-dashed border-border p-5 text-muted-foreground">Create a project to start your first session.</p>
        ) : (
          <section aria-label="Project list" className="space-y-3">
            <label className="block max-w-sm text-sm text-muted-foreground">
              Search projects
              <input type="search" dir="auto" value={query} onChange={(event) => setQuery(event.target.value)} className="mt-1.5 block w-full rounded-lg border border-border bg-secondary/35 px-3 py-2 text-foreground" />
            </label>
            {filtered.length ? (
              <ul className="divide-y divide-border rounded-xl border border-border">
                {filtered.map((project) => (
                  <li key={project.id}>
                    <Link to={`/p/${project.id}`} className="flex min-w-0 items-center justify-between gap-4 rounded-lg px-4 py-3.5 hover:bg-secondary/55">
                      <span dir="auto" className="truncate font-medium">{project.name}</span>
                      <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{fmtDateShort(project.createdAt)}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : <p role="status" className="text-muted-foreground">No projects match your search.</p>}
          </section>
        )}
      </main>
    </div>
  );
}

function CreateProjectForm({ onCreate }: { onCreate: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const restoreFocus = useRef(false);
  useEffect(() => {
    if (open) input.current?.focus();
    else if (restoreFocus.current) trigger.current?.focus();
  }, [open]);

  async function create() {
    if (busy || !name.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const result = await api.createProject({ name: name.trim(), description: null });
      onCreate(result.project.id);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Couldn't create the project");
      setBusy(false);
    }
  }
  function cancel() {
    if (busy) return;
    restoreFocus.current = true;
    setError(null);
    setOpen(false);
  }

  if (!open) return <button ref={trigger} type="button" className="pill-light" onClick={() => setOpen(true)}>Create a project</button>;

  return (
    <form aria-label="New project" className="w-full space-y-3 rounded-xl border border-border bg-secondary/30 p-4 sm:max-w-sm" onSubmit={(event) => { event.preventDefault(); void create(); }} onKeyDown={(event) => {
      if (!isTextComposing(event) && event.key === "Escape") cancel();
    }}>
      <label className="block text-sm text-muted-foreground">
        Project name
        <input ref={input} value={name} onChange={(event) => { setError(null); setName(event.target.value); }} placeholder="Track practice" dir="auto" className="mt-1.5 block w-full rounded-lg border border-border bg-background px-3 py-2 text-foreground" />
      </label>
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={busy || !name.trim()} className="pill-light">{busy ? "Creating…" : "Create project"}</button>
        <button type="button" disabled={busy} onClick={cancel} className="pill-ghost">Cancel</button>
      </div>
      {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
    </form>
  );
}
