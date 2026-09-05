import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";

/** Every integration test gets a real server, real SQLite and an empty media store. */
export async function startServer(env: Record<string, string> = {}) {
  const dataDir = await mkdtemp(join(tmpdir(), "stint-test-"));
  const child = spawn(process.execPath, ["--import", "tsx", "server/src/index.ts"], {
    cwd: new URL("..", import.meta.url),
    env: { ...process.env, HOST: "127.0.0.1", PORT: "0", STINT_DATA_DIR: dataDir, ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let log = "";
  child.stderr.on("data", (chunk) => { log = (log + String(chunk)).slice(-10000); });
  const url = await new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => { child.kill(); reject(new Error(`Server startup timeout: ${log}`)); }, 15000);
    child.once("exit", (code) => { clearTimeout(timer); reject(new Error(`Server exited ${code}: ${log}`)); });
    child.stdout.on("data", (chunk) => {
      log += String(chunk);
      const match = /listening on (http:\/\/127\.0\.0\.1:\d+)/.exec(log);
      if (match) { clearTimeout(timer); resolve(match[1]!); }
    });
  });
  return { url, dataDir, async close() {
    if (child.exitCode === null && child.signalCode === null) {
      const closed = once(child, "exit");
      child.kill("SIGTERM");
      await closed;
    }
    await rm(dataDir, { recursive: true, force: true });
  } };
}

export function client(base: string) {
  const cookies = new Map<string, string>();
  return {
    get cookie() { return [...cookies].map(([k, v]) => `${k}=${v}`).join("; "); },
    async request(path: string, method = "GET", body?: unknown) {
      const headers = new Headers({ cookie: this.cookie });
      if (body !== undefined && !(body instanceof FormData)) headers.set("Content-Type", "application/json");
      const response = await fetch(base + path, { method, headers, body: body instanceof FormData ? body : body === undefined ? undefined : JSON.stringify(body) });
      for (const value of response.headers.getSetCookie()) {
        const pair = value.split(";", 1)[0]!;
        const index = pair.indexOf("=");
        cookies.set(pair.slice(0, index), pair.slice(index + 1));
      }
      return response;
    },
  };
}
