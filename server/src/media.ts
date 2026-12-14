import type { Request, Response } from "express";
import { createReadStream, openSync, fstatSync, closeSync } from "node:fs";
import { filePath, type FileKind } from "./files.js";
import { HttpError } from "./http.js";

import { byteRange } from "./ranges.js";

export function streamMedia(req: Request, res: Response, kind: FileKind, filename: string | null, mime: string) {
  if (!filename) throw new HttpError(404, "No file attached");
  const path = filePath(kind, filename);
  let fd: number;
  try { fd = openSync(path, "r"); } catch { throw new HttpError(404, "The attached file is missing from disk"); }
  streamOpenedMedia(req, res, fd, mime);
}

/** Takes ownership of an already opened descriptor, including HEAD/error paths. */
export function streamOpenedMedia(req: Request, res: Response, fd: number, mime: string) {
  let size: number;
  try { size = fstatSync(fd).size; } catch (error) { closeSync(fd); throw error; }
  res.setHeader("Content-Type", mime);
  res.setHeader("Accept-Ranges", "bytes");
  const range = req.headers.range ? byteRange(req.headers.range, size) : undefined;
  if (range === null) { closeSync(fd); res.status(416).setHeader("Content-Range", `bytes */${size}`).end(); return; }
  if (range) { res.status(206); res.setHeader("Content-Range", `bytes ${range.start}-${range.end}/${size}`); }
  res.setHeader("Content-Length", range ? range.end - range.start + 1 : size);
  if (req.method === "HEAD") { closeSync(fd); res.end(); return; }
  // Size and bytes refer to the same opened file even if it is replaced/deleted.
  const stream = createReadStream("", { ...range, fd, autoClose: true });
  stream.on("error", () => {
    if (res.headersSent) { res.destroy(); return; }
    res.removeHeader("Content-Length"); res.removeHeader("Content-Range");
    res.status(500).json({ error: "The file could not be read" });
  });
  res.on("close", () => stream.destroy());
  stream.pipe(res);
}
