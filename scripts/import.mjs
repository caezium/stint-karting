#!/usr/bin/env node
import { openAsBlob } from "node:fs";
import { readFile, writeFile, rename, mkdir, stat, unlink, rmdir } from "node:fs/promises";
import { createHash, randomBytes } from "node:crypto";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const token = (length) => randomBytes(length).toString("base64url").slice(0, length);
async function main() {
  const manifestPath = process.argv[2] && resolve(process.argv[2]);
  if (!manifestPath || process.argv[2] === "--help") { console.log("Usage: npm run import -- /path/to/session.json\nManifest: { projectName, clips: [{ name, video?, telemetry? }] }\nPaths are relative to the manifest. STINT_URL defaults to http://127.0.0.1:4040.\nProgress and owner access are saved privately under STINT_DATA_DIR/imports."); return; }
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  if (typeof manifest.projectName !== "string" || !manifest.projectName.trim() || !Array.isArray(manifest.clips) || !manifest.clips.length) throw new Error("Manifest needs projectName and a nonempty clips array");
  const names = new Set();
  for (const clip of manifest.clips) {
    if (!clip || typeof clip.name !== "string" || !clip.name.trim() || names.has(clip.name)) throw new Error("Each clip needs a unique, nonempty name");
    names.add(clip.name);
    for (const kind of ["video", "telemetry"]) if (clip[kind]) {
      if (typeof clip[kind] !== "string") throw new Error(`${clip.name}: ${kind} must be a file path`);
      clip[kind] = resolve(dirname(manifestPath), clip[kind]);
      if (!(await stat(clip[kind])).isFile()) throw new Error(`${clip[kind]} is not a regular file`);
    }
  }
  const base = new URL(process.env.STINT_URL ?? "http://127.0.0.1:4040");
  if (!["http:", "https:"].includes(base.protocol) || base.username || base.password || base.pathname !== "/") throw new Error("STINT_URL must be an HTTP(S) origin without credentials or a path");
  const stateDir = join(resolve(process.env.STINT_DATA_DIR ?? join(root, "server", "data")), "imports");
  await mkdir(stateDir, { recursive: true, mode: 0o700 });
  const statePath = join(stateDir, createHash("sha256").update(manifestPath).digest("hex") + ".json");
  const lockPath = statePath + ".lock";
  try { await mkdir(lockPath, { mode: 0o700 }); }
  catch (error) {
    if (error.code !== "EEXIST") throw error;
    throw new Error(`Import lock exists: ${lockPath}\nCheck the recorded process before removing a stale lock directory, then rerun. Never remove a live import's lock.`);
  }
  // No automatic stale-lock deletion: two reclaimers can otherwise both enter.
  // A unique owner entry also prevents old cleanup from removing a newer lock.
  const ownerPath = join(lockPath, `${process.pid}-${token(16)}.json`);
  await writeFile(ownerPath, JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }), { flag: "wx", mode: 0o600 });
  try {
    let state;
    try { state = JSON.parse(await readFile(statePath, "utf8")); }
    catch (error) { if (error.code !== "ENOENT") throw error; state = { version: 1, origin: base.origin, manifest: manifestPath, ownerKey: token(40), projectId: null, clips: {} }; }
    if (state.version !== 1 || state.origin !== base.origin || !/^[\w-]{40}$/.test(state.ownerKey)) throw new Error("Import state belongs to a different server or has an invalid format");
    state.clips = Object.assign(Object.create(null), state.clips);
    const save = async () => { const temp = statePath + ".tmp"; await writeFile(temp, JSON.stringify(state, null, 2), { mode: 0o600 }); await rename(temp, statePath); };
    // Persist creation keys before requests, closing the crash-before-response gap.
    await save();
    const request = async (path, { method = "GET", body, key } = {}) => {
      const headers = new Headers();
      if (state.projectId) headers.set("Cookie", `owner_${state.projectId}=${state.ownerKey}`);
      if (key) headers.set("Idempotency-Key", key);
      if (body !== undefined && !(body instanceof FormData)) { headers.set("Content-Type", "application/json"); body = JSON.stringify(body); }
      const response = await fetch(new URL(path, base), { method, headers, body, redirect: "error" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? `HTTP ${response.status}`);
      return result;
    };
    if (!state.projectId) {
      const result = await request("/api/projects", { method: "POST", key: state.ownerKey, body: { name: manifest.projectName } });
      state.projectId = result.project.id; await save();
    } else await request(`/api/projects/${state.projectId}`);
    for (const clip of manifest.clips) {
      const progress = state.clips[clip.name] ??= { creationKey: token(24), id: null, files: {} };
      await save();
      if (!progress.id) {
        const result = await request(`/api/projects/${state.projectId}/clips`, { method: "POST", key: progress.creationKey, body: { name: clip.name } });
        progress.id = result.clip.id; await save();
      }
      let { clip: current } = await request(`/api/clips/${progress.id}`);
      for (const kind of ["video", "telemetry"]) {
        const path = clip[kind]; if (!path) continue;
        const info = await stat(path);
        const fingerprint = `${path}:${info.size}:${info.mtimeMs}`;
        const saved = progress.files[kind];
        const attached = kind === "video" ? current.videoAvailable : !!current.data && current.data.format !== "aim_xrk_unconverted";
        const filename = kind === "video" ? current.videoFilename : current.data?.filename;
        if (attached && saved?.fingerprint === fingerprint && saved.filename === filename) { console.log(`Already imported: ${clip.name} ${kind}`); continue; }
        // Stream large footage from disk, rather than loading gigabytes into RAM.
        const form = new FormData(); form.append(kind === "video" ? "video" : "data", await openAsBlob(path), basename(path));
        const result = await request(`/api/clips/${progress.id}/${kind === "video" ? "video" : "data"}`, { method: "POST", body: form });
        current = result.clip;
        progress.files[kind] = { fingerprint, filename: kind === "video" ? current.videoFilename : current.data.filename };
        await save(); console.log(`Imported: ${clip.name} ${kind}`);
      }
    }
    console.log(`Project: ${new URL(`/p/${state.projectId}`, base)}\nProgress: ${statePath}\nRestore browser ownership with: npm run access -- ${state.projectId}`);
  } finally {
    try { await unlink(ownerPath); await rmdir(lockPath); }
    catch (error) { if (error.code !== "ENOENT" && error.code !== "ENOTEMPTY") throw error; }
  }
}
main().catch((error) => { console.error(error.message); process.exitCode = 1; });
