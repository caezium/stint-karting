import type { Server as HttpServer, IncomingMessage } from "node:http";
import { WebSocketServer, WebSocket } from "ws";
import { getProjectById } from "./auth.js";
import { cleanText } from "./text.js";

type Client = {
  ws: WebSocket;
  projectId: string;
  role: "owner" | "guest";
  name: string;
  id: string;
};

const clients = new Map<string, Set<Client>>(); // projectId -> clients

export type WsBroadcast =
  | { type: "clip.created"; clip: unknown }
  | { type: "clip.updated"; clip: unknown }
  | { type: "clip.deleted"; id: string }
  | { type: "comment.created"; comment: unknown }
  | { type: "comment.updated"; comment: unknown }
  | { type: "comment.deleted"; id: string; clipId: string }
  | { type: "project.updated"; project: unknown }
  | { type: "laps.changed"; clipId: string; laps: unknown[] }
  | { type: "chapters.changed"; clipId: string; chapters: unknown[] }
  | { type: "presence"; users: { id: string; name: string; role: string }[] };

export function broadcast(projectId: string, payload: WsBroadcast) {
  const set = clients.get(projectId);
  if (!set) return;
  const msg = JSON.stringify(payload);
  for (const c of set) {
    if (c.ws.readyState === WebSocket.OPEN) c.ws.send(msg);
  }
}

function sendPresence(projectId: string) {
  const set = clients.get(projectId);
  if (!set) return;
  const users = [...set].map((c) => ({ id: c.id, name: c.name, role: c.role }));
  broadcast(projectId, { type: "presence", users });
}

function parseUrl(reqUrl: string | undefined) {
  if (!reqUrl) return null;
  try {
    const u = new URL(reqUrl, "http://x");
    const m = u.pathname.match(/^\/ws\/projects\/([^/]+)$/);
    if (!m) return null;
    return {
      projectId: m[1]!,
      name: u.searchParams.get("name") ?? "guest",
      token: u.searchParams.get("t") ?? undefined,
      ownerKey: u.searchParams.get("ownerKey") ?? undefined,
    };
  } catch {
    return null;
  }
}

let _id = 0;

export function attachWsServer(server: HttpServer) {
  const wss = new WebSocketServer({ noServer: true });
  server.on("upgrade", (req: IncomingMessage, socket, head) => {
    const parsed = parseUrl(req.url);
    if (!parsed) {
      socket.destroy();
      return;
    }
    const proj = getProjectById(parsed.projectId);
    if (!proj) {
      socket.destroy();
      return;
    }
    let role: "owner" | "guest" | null = null;
    if (parsed.ownerKey && parsed.ownerKey === proj.owner_key) role = "owner";
    else if (parsed.token && parsed.token === proj.share_token) role = "guest";
    if (!role) {
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      const client: Client = {
        ws,
        projectId: proj.id,
        role,
        name: cleanText(parsed.name, "guest", 60),
        id: `c${++_id}`,
      };
      let set = clients.get(proj.id);
      if (!set) {
        set = new Set();
        clients.set(proj.id, set);
      }
      set.add(client);
      sendPresence(proj.id);
      ws.on("close", () => {
        set!.delete(client);
        if (set!.size === 0) clients.delete(proj.id);
        sendPresence(proj.id);
      });
      ws.on("error", () => {
        try {
          ws.close();
        } catch {
          /* noop */
        }
      });
    });
  });
  const heartbeat = setInterval(() => {
    for (const set of clients.values()) {
      for (const c of set) {
        if (c.ws.readyState === WebSocket.OPEN) {
          try {
            c.ws.ping();
          } catch {
            /* noop */
          }
        }
      }
    }
  }, 30_000);
  heartbeat.unref();
  return () => {
    clearInterval(heartbeat);
    for (const set of clients.values()) for (const client of set) client.ws.terminate();
    clients.clear();
    wss.close();
  };
}
