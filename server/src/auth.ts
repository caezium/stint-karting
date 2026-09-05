import type { Request, Response, NextFunction, CookieOptions } from "express";
import { createHash } from "node:crypto";
import { nanoid } from "nanoid";
import { db, type ProjectRow, type ClipRow, type CommentRow } from "./db.js";
import { param } from "./http.js";

export type AuthContext = { project: ProjectRow; role: "owner" | "guest"; actorId: string };
declare module "express-serve-static-core" {
  interface Request { auth?: AuthContext; clip?: ClipRow; }
}
export const cookieOptions = (secure: boolean): CookieOptions => ({ httpOnly: true, secure, sameSite: "lax", path: "/", maxAge: 365 * 86400 * 1000 });
export function getProjectById(id: string): ProjectRow | null {
  return (db.prepare("SELECT * FROM projects WHERE id = ?").get(id) as ProjectRow | undefined) ?? null;
}
export function getClipById(id: string): ClipRow | null {
  return (db.prepare("SELECT * FROM clips WHERE id = ?").get(id) as ClipRow | undefined) ?? null;
}
export function authenticate(project: ProjectRow, cookies: Record<string, unknown>, token?: unknown): AuthContext | null {
  if (cookies[`owner_${project.id}`] === project.owner_key) return { project, role: "owner", actorId: `owner:${project.id}` };
  if ((token ?? cookies[`share_${project.id}`]) !== project.share_token) return null;
  const secret = cookies.stint_guest;
  const actorId = typeof secret === "string" && /^[\w-]{32}$/.test(secret)
    ? createHash("sha256").update(secret).digest("hex") : "";
  return { project, role: "guest", actorId };
}
export function establishGuest(req: Request, res: Response) {
  if (typeof req.cookies.stint_guest !== "string" || !/^[\w-]{32}$/.test(req.cookies.stint_guest)) {
    req.cookies.stint_guest = nanoid(32);
    res.cookie("stint_guest", req.cookies.stint_guest, cookieOptions(req.secure));
  }
}
function authForProject(req: Request, res: Response, project: ProjectRow) {
  const context = authenticate(project, req.cookies, req.query.t);
  if (!context) return;
  if (context.role === "guest") {
    establishGuest(req, res);
    res.cookie(`share_${project.id}`, project.share_token, cookieOptions(req.secure));
  } else {
    // Refresh legacy readable cookies with the same capability, now HttpOnly.
    res.cookie(`owner_${project.id}`, project.owner_key, cookieOptions(req.secure));
  }
  req.auth = authenticate(project, req.cookies, req.query.t)!;
}
export function authProject(req: Request, res: Response, next: NextFunction) {
  const project = getProjectById(param(req, "projectId", "id"));
  if (project) authForProject(req, res, project);
  next();
}
export function authClip(req: Request, res: Response, next: NextFunction) {
  const clip = getClipById(param(req, "clipId", "id"));
  const project = clip && getProjectById(clip.project_id);
  if (project) { authForProject(req, res, project); if (req.auth) req.clip = clip; }
  next();
}
export function requireAuth(req: Request, res: Response, next: NextFunction) {
  if (!req.auth) { res.status(403).json({ error: "Forbidden" }); return; }
  next();
}
export function requireOwner(req: Request, res: Response, next: NextFunction) {
  if (req.auth?.role !== "owner") { res.status(403).json({ error: "Owner only" }); return; }
  next();
}
export function canEditComment(auth: AuthContext, comment: CommentRow): boolean {
  return auth.role === "owner" || (!!comment.author_id && comment.author_id === auth.actorId);
}
