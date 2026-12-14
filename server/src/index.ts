import express from "express";
import cookieParser from "cookie-parser";
import { createServer } from "node:http";
import { resolve, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { existsSync } from "node:fs";

import { workspaceRouter } from "./routes/workspace.js";
import { sessionsRouter } from "./routes/sessions.js";
import { projectsRouter } from "./routes/projects.js";
import { clipsRouter, clipMediaRouter } from "./routes/clips.js";
import { commentsRouter } from "./routes/comments.js";
import { exportsRouter } from "./routes/exports.js";
import { lapsRouter } from "./routes/laps.js";
import { attachWsServer } from "./ws.js";
import { browserBoundary, handleError } from "./http.js";
import { db } from "./db.js";
import { flushRemovals } from "./files.js";
flushRemovals();

const __dirname = dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT ?? 4040);

const app = express();
app.disable("x-powered-by");
app.use(cookieParser());
app.use(express.json({ limit: "2mb" }));
app.use("/api", browserBoundary);

app.get("/api/health", (_req, res) => {
  res.json({ ok: true, version: "0.1.0" });
});

// Surface the XRK converter status so the upload UI can tell the user
// whether dropping a raw .xrk will work or not.
import { xrkStatus } from "./xrk.js";
app.get("/api/xrk-status", async (_req, res) => {
  res.json(await xrkStatus());
});

app.use("/api/projects", projectsRouter);
app.use("/api/projects/:projectId/clips", clipsRouter);
app.use("/api/projects/:projectId/sessions", sessionsRouter);
app.use("/api/clips", workspaceRouter);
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

app.use("/api", (_req, res) => { res.status(404).json({ error: "Not found" }); });
app.use(handleError);

const server = createServer(app);
const closeWs = attachWsServer(server);

const HOST = process.env.HOST ?? "127.0.0.1";
server.listen(PORT, HOST, () => {
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : PORT;
  console.log(`stint server listening on http://${HOST}:${port}`);
});
function shutdown() {
  closeWs();
  server.close(() => { db.close(); process.exit(0); });
  setTimeout(() => process.exit(1), 5000).unref();
}
process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
