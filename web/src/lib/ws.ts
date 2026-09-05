import type { ServerEvent } from "@stint/shared";

export type WsHandlers = {
  onEvent: (e: ServerEvent) => void;
  onOpen?: () => void;
  onClose?: () => void;
};

export function connectWs(
  projectId: string,
  opts: { name: string },
  handlers: WsHandlers,
): () => void {
  let ws: WebSocket | null = null;
  let closed = false;
  let backoff = 500;
  let reconnect: ReturnType<typeof setTimeout> | undefined;

  const open = () => {
    if (closed) return;
    const proto = location.protocol === "https:" ? "wss" : "ws";
    const params = new URLSearchParams();
    params.set("name", opts.name);
    const url = `${proto}://${location.host}/ws/projects/${projectId}?${params.toString()}`;
    ws = new WebSocket(url);
    ws.onopen = () => {
      backoff = 500;
      handlers.onOpen?.();
    };
    ws.onmessage = (ev) => {
      try {
        const e = JSON.parse(ev.data) as ServerEvent;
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
        reconnect = setTimeout(open, wait);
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
    clearTimeout(reconnect);
    try {
      ws?.close();
    } catch {
      /* noop */
    }
  };
}
