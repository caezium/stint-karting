import express from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import { createServer } from "node:http";
import { resolve, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { existsSync } from "node:fs";

import { projectsRouter } from "./routes/projects.js";
import { clipsRouter, clipMediaRouter } from "./routes/clips.js";
import { commentsRouter } from "./routes/comments.js";
import { exportsRouter } from "./routes/exports.js";
import { lapsRouter } from "./routes/laps.js";
import { attachWsServer } from "./ws.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT ?? 4040);

const app = express();
app.disable("x-powered-by");
app.use(cors({ origin: true, credentials: true }));
app.use(cookieParser());
app.use(express.json({ limit: "2mb" }));

app.get("/api/health", (_req, res) => {
  res.json({ ok: true, version: "0.1.0" });
});

// Surface the XRK converter status so the upload UI can tell the user
// whether dropping a raw .xrk will work or not.
import { xrkStatus } from "./xrk.js";
app.get("/api/xrk-status", (_req, res) => {
  res.json(xrkStatus());
});

app.use("/api/projects", projectsRouter);
app.use("/api/projects/:projectId/clips", clipsRouter);
app.use("/api/clips", clipMediaRouter);
app.use("/api/clips", commentsRouter); // /:clipId/comments
app.use("/api/clips", lapsRouter); // /:id/laps, /:id/chapters
app.use("/api/clips", exportsRouter); // /:id/markers.{fcpxml,csv}, /:id/comments.txt

const webDist = resolve(__dirname, "..", "..", "web", "dist");
if (existsSync(webDist)) {
  app.use(express.static(webDist));
  app.get(/^(?!\/api\/|\/ws\/).*/, (_req, res) => {
    res.sendFile(join(webDist, "index.html"));
  });
}

const server = createServer(app);
attachWsServer(server);

server.listen(PORT, () => {
  // eslint-disable-next-line no-console
  console.log(`stint server listening on http://localhost:${PORT}`);
});
