import type { Request } from "express";
import { HttpError } from "./http.js";

/** A project capability alone must not expose this Mac's files or local logger. */
export function requireLocal(req: Request) {
  if (!["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket.remoteAddress ?? "")) throw new HttpError(403, "Open Stint on the Mac running it to use local files or a logger");
}
