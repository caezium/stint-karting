import type { Request, Response } from "express";
import { createReadStream, statSync } from "node:fs";
import { filePath, type FileKind } from "./files.js";
import { HttpError } from "./http.js";

import { byteRange } from "./ranges.js";

export function streamMedia(req: Request, res: Response, kind: FileKind, filename: string | null, mime: string) {
  if (!filename) throw new HttpError(404, "No file attached");
  const path = filePath(kind, filename);
  let size: number;
  try { size = statSync(path).size; } catch { throw new HttpError(404, "The attached file is missing from disk"); }
  res.setHeader("Content-Type", mime);
  res.setHeader("Accept-Ranges", "bytes");
  const range = req.headers.range ? byteRange(req.headers.range, size) : undefined;
  if (range === null) { res.status(416).setHeader("Content-Range", `bytes */${size}`).end(); return; }
  if (range) { res.status(206); res.setHeader("Content-Range", `bytes ${range.start}-${range.end}/${size}`); }
  res.setHeader("Content-Length", range ? range.end - range.start + 1 : size);
  if (req.method === "HEAD") { res.end(); return; }
  const stream = createReadStream(path, range);
  stream.on("error", () => { if (!res.headersSent) res.status(404).end(); else res.destroy(); });
  res.on("close", () => stream.destroy());
  stream.pipe(res);
}
