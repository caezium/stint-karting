import { param } from "./http.js";
import type { Request, Response, NextFunction } from "express";
import { db, type ProjectRow, type ClipRow } from "./db.js";

export type AuthContext = {
  project: ProjectRow;
  role: "owner" | "guest";
};

declare module "express-serve-static-core" {
  interface Request {
    auth?: AuthContext;
    clip?: ClipRow;
  }
}

export function getProjectById(id: string): ProjectRow | null {
  return (db.prepare("SELECT * FROM projects WHERE id = ?").get(id) as ProjectRow | undefined) ?? null;
}

export function getClipById(id: string): ClipRow | null {
  return (db.prepare("SELECT * FROM clips WHERE id = ?").get(id) as ClipRow | undefined) ?? null;
}

function authForProject(req: Request, proj: ProjectRow): AuthContext | null {
  const ownerKey = req.cookies?.[`owner_${proj.id}`];
  if (ownerKey && ownerKey === proj.owner_key) {
    return { project: proj, role: "owner" };
  }
  const token = (req.query.t as string | undefined) ?? req.cookies?.[`share_${proj.id}`];
  if (token && token === proj.share_token) {
    return { project: proj, role: "guest" };
  }
  return null;
}

export function authProject(req: Request, _res: Response, next: NextFunction) {
  const id = param(req, "projectId", "id");
  if (!id) return next();
  const proj = getProjectById(id);
  if (!proj) return next();
  const ctx = authForProject(req, proj);
  if (ctx) req.auth = ctx;
  next();
}

export function authClip(req: Request, _res: Response, next: NextFunction) {
  const id = param(req, "clipId", "id");
  if (!id) return next();
  const clip = getClipById(id);
  if (!clip) return next();
  const proj = getProjectById(clip.project_id);
  if (!proj) return next();
  const ctx = authForProject(req, proj);
  if (ctx) {
    req.auth = ctx;
    req.clip = clip;
  }
  next();
}

export function requireAuth(req: Request, res: Response, next: NextFunction) {
  if (!req.auth) {
    res.status(403).json({ error: "Forbidden" });
    return;
  }
  next();
}

export function requireOwner(req: Request, res: Response, next: NextFunction) {
  if (!req.auth || req.auth.role !== "owner") {
    res.status(403).json({ error: "Owner only" });
    return;
  }
  next();
}
