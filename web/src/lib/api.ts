import type { Project, Clip, Comment, Role, WorkflowStatus, Lap, Chapter, ClipWorkspace } from "./types";

async function req<T>(input: RequestInfo, init?: RequestInit): Promise<T> {
  const r = await fetch(input, { credentials: "include", ...init });
  if (!r.ok) {
    let msg = `${r.status} ${r.statusText}`;
    try {
      const j = (await r.json()) as { error?: string };
      if (j?.error) msg = j.error;
    } catch {
      /* noop */
    }
    throw new Error(msg);
  }
  if (r.status === 204) return undefined as T;
  const ct = r.headers.get("content-type") || "";
  if (ct.includes("application/json")) return r.json() as Promise<T>;
  return (await r.text()) as unknown as T;
}

const jsonHeaders = { "Content-Type": "application/json; charset=utf-8" };

export const api = {
  health: () => req<{ ok: boolean }>("/api/health"),

  // Projects
  listMyProjects: () => req<{ projects: Project[] }>("/api/projects"),
  createProject: (body: { name: string; description?: string | null }) =>
    req<{ project: Project; ownerKey: string; shareToken: string }>("/api/projects", {
      method: "POST",
      headers: jsonHeaders,
      body: JSON.stringify(body),
    }),
  getProject: (id: string, token?: string | null, signal?: AbortSignal) =>
    req<{ project: Project; role: Role; actorId: string }>(
      `/api/projects/${id}${token ? `?t=${encodeURIComponent(token)}` : ""}`,
      { signal },
    ),
  updateProject: (id: string, patch: Partial<Project>) =>
    req<{ project: Project }>(`/api/projects/${id}`, {
      method: "PATCH",
      headers: jsonHeaders,
      body: JSON.stringify(patch),
    }),
  deleteProject: (id: string) =>
    req<{ ok: true }>(`/api/projects/${id}`, { method: "DELETE" }),
  claimProject: (id: string, token: string) =>
    req<{ ok: true }>(`/api/projects/${id}/claim`, {
      method: "POST",
      headers: jsonHeaders,
      body: JSON.stringify({ token }),
    }),
  restoreOwner: (id: string, ownerKey: string) => req<{ ok: true }>(`/api/projects/${id}/owner-claim`, { method: "POST", headers: jsonHeaders, body: JSON.stringify({ ownerKey }) }),

  // Clips
  listClips: (projectId: string, signal?: AbortSignal) =>
    req<{ clips: Clip[] }>(`/api/projects/${projectId}/clips`, { signal }),
  createClip: (projectId: string, body: { name: string }) =>
    req<{ clip: Clip }>(`/api/projects/${projectId}/clips`, {
      method: "POST",
      headers: jsonHeaders,
      body: JSON.stringify(body),
    }),
  getClipWorkspace: (id: string, token?: string | null, signal?: AbortSignal) => req<ClipWorkspace>(`/api/clips/${id}/workspace${token ? `?t=${encodeURIComponent(token)}` : ""}`, { signal }),
  getClip: (id: string, token?: string | null) => req<{ clip: Clip }>(`/api/clips/${id}${token ? `?t=${encodeURIComponent(token)}` : ""}`),
  updateClip: (id: string, patch: { name?: string; workflowStatus?: WorkflowStatus; sortOrder?: number }) =>
    req<{ clip: Clip }>(`/api/clips/${id}`, {
      method: "PATCH",
      headers: jsonHeaders,
      body: JSON.stringify(patch),
    }),
  deleteClip: (id: string) => req<{ ok: true }>(`/api/clips/${id}`, { method: "DELETE" }),

  /** Upload a telemetry CSV (multipart). Returns the updated clip with `.data`. */
  uploadClipData: async (clipId: string, file: File, onProgress?: (frac: number) => void) => {
    const fd = new FormData();
    fd.append("data", file, file.name);
    // Use XHR to get progress events (fetch doesn't expose upload progress yet).
    return new Promise<{ ok: true; clip: Clip; laps: Lap[] }>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open("POST", `/api/clips/${clipId}/data`);
      xhr.withCredentials = true;
      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable && onProgress) onProgress(e.loaded / e.total);
      };
      xhr.onload = () => {
        try {
          const j = JSON.parse(xhr.responseText);
          if (xhr.status >= 200 && xhr.status < 300) resolve(j);
          else {
            // Attach the actionable `docs` block (libxrk-missing case) onto
            // the Error so the panel can render it as a multiline hint.
            const err = new Error(j.error || `${xhr.status}`);
            if (typeof j.docs === "string") {
              (err as Error & { docs?: string }).docs = j.docs;
            }
            if (j.clip) (err as Error & { clip?: Clip }).clip = j.clip;
            reject(err);
          }
        } catch {
          reject(new Error(`${xhr.status} ${xhr.statusText}`));
        }
      };
      xhr.onerror = () => reject(new Error("Network error"));
      xhr.send(fd);
    });
  },
  convertClipData: (id: string) => req<{ clip: Clip; laps: Lap[] }>(`/api/clips/${id}/data/convert`, { method: "POST" }),
  clipDataUrl: (clipId: string) => `/api/clips/${clipId}/data`,
  xrkStatus: () =>
    req<{ configured: boolean; python?: string; via?: string; reason?: string }>(
      "/api/xrk-status",
    ),
  setClipDataSync: (clipId: string, syncOffsetSeconds: number) =>
    req<{ ok: true; clip: Clip }>(`/api/clips/${clipId}/data/sync`, {
      method: "PATCH",
      headers: jsonHeaders,
      body: JSON.stringify({ syncOffsetSeconds }),
    }),
  deleteClipData: (clipId: string) =>
    req<{ ok: true; clip: Clip; laps: Lap[] }>(`/api/clips/${clipId}/data`, { method: "DELETE" }),
  uploadClipVideo: (
    id: string,
    file: File,
    durationSeconds?: number,
    onProgress?: (pct: number) => void,
  ) => {
    const form = new FormData();
    form.append("video", file);
    if (durationSeconds) form.append("durationSeconds", String(durationSeconds));
    return xhrUpload<{ ok: true; clip: Clip }>(`/api/clips/${id}/video`, form, onProgress);
  },
  clipVideoUrl: (id: string) => `/api/clips/${id}/video`,

  // Comments
  listComments: (clipId: string) =>
    req<{ comments: Comment[] }>(`/api/clips/${clipId}/comments`),
  createComment: (
    clipId: string,
    body: {
      t: number | null;
      body: string;
      authorName?: string;
      parentCommentId?: string | null;
      drawing?: unknown;
    },
  ) =>
    req<{ comment: Comment }>(`/api/clips/${clipId}/comments`, {
      method: "POST",
      headers: jsonHeaders,
      body: JSON.stringify(body),
    }),
  updateComment: (
    clipId: string,
    commentId: string,
    patch: {
      body?: string;
      t?: number | null;
      resolved?: boolean;
      drawing?: unknown;
      statusTag?: "done" | "important" | null;
    },
  ) =>
    req<{ comment: Comment }>(`/api/clips/${clipId}/comments/${commentId}`, {
      method: "PATCH",
      headers: jsonHeaders,
      body: JSON.stringify(patch),
    }),
  deleteComment: (clipId: string, commentId: string) =>
    req<{ ok: true; deletedIds: string[] }>(`/api/clips/${clipId}/comments/${commentId}`, { method: "DELETE" }),

  /** Create the comment and recording in a single request. */
  createVoiceComment: async (
    clipId: string,
    comment: { t: number | null; body: string; authorName: string },
    blob: Blob,
    durationSeconds: number,
    peaks: number[],
    transcript?: string,
  ) => {
    const fd = new FormData();
    const ext = blob.type.includes("ogg")
      ? "ogg"
      : blob.type.includes("mp4")
        ? "m4a"
        : blob.type.includes("mpeg")
          ? "mp3"
          : blob.type.includes("wav")
            ? "wav"
            : "webm";
    fd.append("comment", JSON.stringify(comment));
    fd.append("audio", blob, `voice.${ext}`);
    fd.append("durationSeconds", String(durationSeconds));
    fd.append("peaks", JSON.stringify(peaks));
    if (transcript) fd.append("transcript", transcript);
    return req<{ comment: Comment }>(`/api/clips/${clipId}/comments`, {
      method: "POST",
      body: fd,
    });
  },
  commentAudioUrl: (clipId: string, commentId: string) =>
    `/api/clips/${clipId}/comments/${commentId}/audio`,

  // Laps
  listLaps: (clipId: string) => req<{ laps: Lap[] }>(`/api/clips/${clipId}/laps`),
  /** Re-derive laps from the attached telemetry's lap counter. */
  detectLaps: (clipId: string) =>
    req<{ laps: Lap[]; detected: number }>(`/api/clips/${clipId}/laps/detect`, {
      method: "POST",
    }),
  /** Mark a lap boundary at a video time — closes the lap that was open there. */
  markLap: (clipId: string, t: number) =>
    req<{ laps: Lap[] }>(`/api/clips/${clipId}/laps`, {
      method: "POST",
      headers: jsonHeaders,
      body: JSON.stringify({ t }),
    }),
  deleteLap: (clipId: string, lapId: string) =>
    req<{ laps: Lap[] }>(`/api/clips/${clipId}/laps/${lapId}`, { method: "DELETE" }),
  clearLaps: (clipId: string) =>
    req<{ laps: Lap[] }>(`/api/clips/${clipId}/laps`, { method: "DELETE" }),

  // Chapters
  listChapters: (clipId: string) => req<{ chapters: Chapter[] }>(`/api/clips/${clipId}/chapters`),
  createChapter: (clipId: string, body: { title: string; startT: number; endT: number }) =>
    req<{ chapters: Chapter[] }>(`/api/clips/${clipId}/chapters`, {
      method: "POST",
      headers: jsonHeaders,
      body: JSON.stringify(body),
    }),
  updateChapter: (
    clipId: string,
    chapterId: string,
    patch: { title?: string; startT?: number; endT?: number },
  ) =>
    req<{ chapters: Chapter[] }>(`/api/clips/${clipId}/chapters/${chapterId}`, {
      method: "PATCH",
      headers: jsonHeaders,
      body: JSON.stringify(patch),
    }),
  deleteChapter: (clipId: string, chapterId: string) =>
    req<{ chapters: Chapter[] }>(`/api/clips/${clipId}/chapters/${chapterId}`, {
      method: "DELETE",
    }),

  // Exports
  fcpxmlUrl: (clipId: string, includeResolved = false) =>
    `/api/clips/${clipId}/markers.fcpxml${includeResolved ? "?include=resolved" : ""}`,
  csvUrl: (clipId: string, includeResolved = false) =>
    `/api/clips/${clipId}/markers.csv${includeResolved ? "?include=resolved" : ""}`,
  txtUrl: (clipId: string, includeResolved = false) =>
    `/api/clips/${clipId}/comments.txt${includeResolved ? "?include=resolved" : ""}`,
};

function xhrUpload<T>(url: string, body: FormData, onProgress?: (pct: number) => void): Promise<T> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", url);
    xhr.withCredentials = true;
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && onProgress) onProgress(e.loaded / e.total);
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          resolve(JSON.parse(xhr.responseText) as T);
        } catch {
          reject(new Error("Bad response"));
        }
      } else {
        let msg = `${xhr.status} ${xhr.statusText}`;
        try {
          const j = JSON.parse(xhr.responseText) as { error?: string };
          if (j?.error) msg = j.error;
        } catch {
          /* noop */
        }
        reject(new Error(msg));
      }
    };
    xhr.onerror = () => reject(new Error("Network error"));
    xhr.send(body);
  });
}
