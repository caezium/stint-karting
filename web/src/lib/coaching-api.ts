import { decodeArray, decodeSession, decodeWorkspace, responseField, type Session, type CoachingWorkspace } from "@stint/shared";

export const sessionBase = (projectId: string) => `/api/projects/${encodeURIComponent(projectId)}/sessions`;
export const sessionUrl = (projectId: string, sessionId: string) => `${sessionBase(projectId)}/${encodeURIComponent(sessionId)}`;
export async function coachingRequest(url: string, options: RequestInit = {}): Promise<unknown> {
  const response = await fetch(url, { credentials: "include", ...options });
  const value: unknown = await response.json();
  if (!response.ok) { const error = responseField(value, "error"); throw new Error(typeof error === "string" ? error : `Request failed (${response.status})`); }
  return value;
}
export function postJson(url: string, body: unknown, signal?: AbortSignal, method = "POST") {
  return coachingRequest(url, { method, signal, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
}
export async function loadSessions(project: string, signal?: AbortSignal): Promise<Session[]> {
  return decodeArray(responseField(await coachingRequest(sessionBase(project), { signal }), "sessions"), decodeSession);
}
export async function loadWorkspace(project: string, session: string, signal?: AbortSignal): Promise<CoachingWorkspace> {
  return decodeWorkspace(await coachingRequest(sessionUrl(project, session), { signal }));
}
export const errorMessage = (error: unknown) => error instanceof Error ? error.message : "The operation failed";
