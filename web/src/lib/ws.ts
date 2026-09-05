import type { Comment, Clip, PresenceUser, Lap, Chapter } from "./types";

type Event =
  | { type: "clip.created"; clip: Clip }
  | { type: "clip.updated"; clip: Clip }
  | { type: "clip.deleted"; id: string }
  | { type: "comment.created"; comment: Comment }
  | { type: "comment.updated"; comment: Comment }
  | { type: "comment.deleted"; id: string; clipId: string }
  | { type: "project.updated"; project: Record<string, unknown> }
  | { type: "laps.changed"; clipId: string; laps: Lap[] }
  | { type: "chapters.changed"; clipId: string; chapters: Chapter[] }
  | { type: "presence"; users: PresenceUser[] };

export type WsHandlers = {
  onEvent: (e: Event) => void;
  onOpen?: () => void;
  onClose?: () => void;
};

export function connectWs(
  projectId: string,
  opts: { name: string; ownerKey?: string | null; shareToken?: string | null },
  handlers: WsHandlers,
): () => void {
  let ws: WebSocket | null = null;
  let closed = false;
  let backoff = 500;

  const open = () => {
    const proto = location.protocol === "https:" ? "wss" : "ws";
    const params = new URLSearchParams();
    params.set("name", opts.name);
    if (opts.ownerKey) params.set("ownerKey", opts.ownerKey);
    if (opts.shareToken) params.set("t", opts.shareToken);
    const url = `${proto}://${location.host}/ws/projects/${projectId}?${params.toString()}`;
    ws = new WebSocket(url);
    ws.onopen = () => {
      backoff = 500;
      handlers.onOpen?.();
    };
    ws.onmessage = (ev) => {
      try {
        const e = JSON.parse(ev.data) as Event;
        handlers.onEvent(e);
      } catch {
        /* noop */
      }
    };
    ws.onclose = () => {
      handlers.onClose?.();
      if (!closed) {
        const wait = Math.min(backoff, 5000);
        backoff = Math.min(backoff * 2, 5000);
        setTimeout(open, wait);
      }
    };
    ws.onerror = () => {
      try {
        ws?.close();
      } catch {
        /* noop */
      }
    };
  };

  open();
  return () => {
    closed = true;
    try {
      ws?.close();
    } catch {
      /* noop */
    }
  };
}
