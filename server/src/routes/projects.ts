import { clipFiles, queueRemoval, flushRemovals } from "../files.js";
import { sessionFiles } from "../coaching-store.js";
import { param, HttpError } from "../http.js";
import { Router } from "express";
import { nanoid } from "nanoid";
import { db, transaction, type ProjectRow, type ClipRow } from "../db.js";
import { authProject, getProjectById, cookieOptions, establishGuest, requireAuth, requireOwner } from "../auth.js";
import { broadcast, closeProject } from "../ws.js";
import { wireProject } from "../wire.js";
import { cleanText, limitText } from "../text.js";

export const projectsRouter = Router();

projectsRouter.post("/", (req, res) => {
  const importKey = req.get("Idempotency-Key");
  if (importKey && !/^[\w-]{40}$/.test(importKey)) throw new HttpError(400, "Invalid creation key");
  const existing = importKey ? db.prepare("SELECT * FROM projects WHERE owner_key = ?").get(importKey) as ProjectRow | undefined : undefined;
  if (existing) {
    res.cookie(`owner_${existing.id}`, existing.owner_key, cookieOptions(req.secure));
    res.json({ project: wireProject(existing, "owner"), ownerKey: existing.owner_key, shareToken: existing.share_token });
    return;
  }
  const id = nanoid(10);
  const ownerKey = importKey ?? nanoid(40);
  const shareToken = nanoid(16);
  const raw = (req.body ?? {}) as Record<string, unknown>;
  const name = cleanText(raw.name, "Untitled project", 120);
  const description =
    typeof raw.description === "string" && raw.description.trim()
      ? limitText(raw.description.trim(), 500)
      : null;

  db.prepare(
    `INSERT INTO projects (id, name, description, owner_key, share_token) VALUES (?, ?, ?, ?, ?)`,
  ).run(id, name, description, ownerKey, shareToken);

  res.cookie(`owner_${id}`, ownerKey, cookieOptions(req.secure));
  const proj = getProjectById(id)!;
  res.json({ project: wireProject(proj, "owner"), ownerKey, shareToken });
});

// Possession of the local database (or the creation key saved by the importer)
// permits restoring the same browser capability, without exposing it in URLs.
projectsRouter.post("/:id/owner-claim", (req, res) => {
  const project = getProjectById(param(req, "id"));
  if (!project || req.body?.ownerKey !== project.owner_key) throw new HttpError(403, "Invalid owner access key");
  res.cookie(`owner_${project.id}`, project.owner_key, cookieOptions(req.secure));
  res.json({ ok: true });
});

// List the projects this browser owns (owner_<id> cookie present and matching).
projectsRouter.get("/", (req, res) => {
  const all = db.prepare("SELECT * FROM projects ORDER BY created_at DESC").all() as ProjectRow[];
  const owned = all.filter((p) => req.cookies?.[`owner_${p.id}`] === p.owner_key);
  res.json({ projects: owned.map((p) => wireProject(p, "owner")) });
});

projectsRouter.get("/:id", authProject, requireAuth, (req, res) => {
  res.json({ project: wireProject(req.auth!.project, req.auth!.role), role: req.auth!.role, actorId: req.auth!.actorId });
});

projectsRouter.patch("/:id", authProject, requireAuth, requireOwner, (req, res) => {
  const map: Record<string, string> = { name: "name", description: "description" };
  const sets: string[] = [];
  const vals: (string | null)[] = [];
  for (const [k, col] of Object.entries(map)) {
    if (k in req.body) {
      sets.push(`${col} = ?`);
      if (col === "name") vals.push(cleanText(req.body[k], "Untitled project", 120));
      else if (typeof req.body[k] === "string" && req.body[k].trim()) vals.push(limitText(req.body[k].trim(), 500));
      else vals.push(null);
    }
  }
  if (sets.length) {
    vals.push(req.auth!.project.id);
    db.prepare(`UPDATE projects SET ${sets.join(", ")} WHERE id = ?`).run(...vals);
  }
  const fresh = getProjectById(req.auth!.project.id)!;
  const { shareToken: _token, ...publicProject } = wireProject(fresh, "guest");
  broadcast(fresh.id, { type: "project.updated", project: publicProject });
  res.json({ project: wireProject(fresh, "owner") });
});

projectsRouter.delete("/:id", authProject, requireAuth, requireOwner, (req, res) => {
  transaction(() => {
    const clips = db.prepare("SELECT * FROM clips WHERE project_id = ?").all(req.auth!.project.id) as ClipRow[];
    queueRemoval(clips.flatMap(clipFiles));
    queueRemoval(sessionFiles(req.auth!.project.id));
    db.prepare("DELETE FROM projects WHERE id = ?").run(req.auth!.project.id);
  });
  flushRemovals();
  closeProject(req.auth!.project.id);
  res.json({ ok: true });
});

// Guests claim the share cookie so subsequent requests don't need ?t=
projectsRouter.post("/:id/claim", (req, res) => {
  const proj = getProjectById(param(req, "id"));
  if (!proj) {
    res.status(404).json({ error: "Not found" });
    return;
  }
  const token = (req.body?.token as string | undefined) ?? (req.query.t as string | undefined);
  if (!token || token !== proj.share_token) {
    res.status(403).json({ error: "Bad token" });
    return;
  }
  res.cookie(`share_${proj.id}`, proj.share_token, cookieOptions(req.secure));
  establishGuest(req, res);
  res.json({ ok: true });
});
