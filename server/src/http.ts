import type { ErrorRequestHandler, RequestHandler, Request } from "express";
import type { IncomingMessage } from "node:http";
import multer from "multer";
import { networkInterfaces } from "node:os";

export class HttpError extends Error {
  constructor(public readonly status: number, message: string) { super(message); }
}

export function param(req: Request, ...names: string[]): string {
  const value = names.map((name) => req.params[name]).find((value) => value !== undefined);
  if (typeof value !== "string" || !/^[\w-]{1,80}$/.test(value)) throw new HttpError(400, "Invalid resource identifier");
  return value;
}

/** HTTP and WebSocket upgrades use the same browser-origin boundary. */
export function allowedOrigin(req: IncomingMessage): boolean {
  // Matching an arbitrary Host header to Origin alone admits DNS rebinding.
  // Accept loopback, the configured host/origin, or this machine's interface IPs.
  try {
    const host = new URL(`http://${req.headers.host}`).hostname.replace(/^\[|\]$/g, "");
    const publicHost = process.env.STINT_PUBLIC_ORIGIN ? new URL(process.env.STINT_PUBLIC_ORIGIN).hostname.replace(/^\[|\]$/g, "") : "";
    const local = ["localhost", "127.0.0.1", "::1", process.env.HOST, publicHost];
    const interfaces = Object.values(networkInterfaces()).flatMap((values) => values?.map((value) => value.address) ?? []);
    if (!local.includes(host) && !interfaces.includes(host)) return false;
  } catch { return false; }
  const origin = req.headers.origin;
  if (!origin) return req.headers["sec-fetch-site"] !== "cross-site";
  try {
    const url = new URL(origin);
    return ["http:", "https:"].includes(url.protocol) && (
      url.host === req.headers.host || origin === process.env.STINT_PUBLIC_ORIGIN
    );
  } catch { return false; }
}

export const browserBoundary: RequestHandler = (req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "same-origin");
  res.setHeader("Cache-Control", "no-store");
  if (!allowedOrigin(req)) return next(new HttpError(403, "Request origin is not allowed"));
  if (req.is("application/json") && (req.body === null || typeof req.body !== "object" || Array.isArray(req.body))) {
    return next(new HttpError(400, "Expected a JSON object"));
  }
  next();
};

export const handleError: ErrorRequestHandler = (error: unknown, _req, res, next) => {
  if (res.headersSent) return next(error);
  if (error instanceof HttpError) { res.status(error.status).json({ error: error.message }); return; }
  if (error instanceof multer.MulterError) {
    res.status(error.code === "LIMIT_FILE_SIZE" ? 413 : 400).json({ error: error.message });
    return;
  }
  if (error instanceof SyntaxError || (typeof error === "object" && error !== null && "status" in error && error.status === 400)) {
    res.status(400).json({ error: "Invalid request body" }); return;
  }
  if (typeof error === "object" && error !== null && "status" in error && error.status === 413) {
    res.status(413).json({ error: "Request is too large" }); return;
  }
  console.error("Request failed:", error);
  res.status(500).json({ error: "The request could not be completed" });
};
