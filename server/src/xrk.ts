/** Bounded, asynchronous XRK conversion. Optional tooling never blocks HTTP. */
import { spawn, execFile } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
const exec = promisify(execFile);
const scriptDefault = resolve(dirname(fileURLToPath(import.meta.url)), "..", "scripts", "xrk_convert.py");
export const XRK_EXTENSIONS = [".xrk", ".xrz", ".drk"] as const;
export const isXrkExtension = (name: string) => XRK_EXTENSIONS.some((ext) => name.toLowerCase().endsWith(ext));
type Resolution = { ok: true; python: string; script: string; via: string } | { ok: false; reason: string };
let cached: { expires: number; result: Promise<Resolution> } | null = null;
export function resolveXrkConverter(): Promise<Resolution> {
  if (cached && cached.expires > Date.now()) return cached.result;
  const result = (async (): Promise<Resolution> => {
    const script = process.env.STINT_XRK_SCRIPT ?? scriptDefault;
    if (!existsSync(script)) return { ok: false, reason: "XRK conversion script was not found" };
    const candidates: { python: string; via: string }[] = [];
    if (process.env.STINT_XRK_PYTHON) candidates.push({ python: process.env.STINT_XRK_PYTHON, via: "STINT_XRK_PYTHON" });
    else if (process.env.STINT_XRK_VENV) candidates.push({ python: join(process.env.STINT_XRK_VENV, "bin", "python"), via: "STINT_XRK_VENV" });
    else {
      const localPython = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", ".venv", "bin", "python");
      if (existsSync(localPython)) candidates.push({ python: localPython, via: "project .venv" });
      candidates.push({ python: "python3", via: "PATH" });
    }
    // Each probe is bounded and they run concurrently. Bare executables resolve
    // through PATH; existsSync('python3') incorrectly rejects those commands.
    const results = await Promise.all(candidates.map(async (candidate) => {
      try { await exec(candidate.python, ["-c", "import libxrk; from libxrk import aim_xrk"], { timeout: 5000, maxBuffer: 65536 }); return candidate; }
      catch { return null; }
    }));
    const found = results.find((value) => value !== null);
    return found ? { ok: true, ...found, script } : { ok: false, reason: "No Python with libxrk found. Install it in a virtual environment and set STINT_XRK_PYTHON to that environment's Python, or upload a CSV export." };
  })();
  cached = { expires: Date.now() + 30000, result };
  return result;
}
export type XrkConvertResult = { ok: true; csvPath: string } | { ok: false; error: string };
export async function convertXrk(input: string, output: string): Promise<XrkConvertResult> {
  const converter = await resolveXrkConverter();
  if (!converter.ok) return { ok: false, error: converter.reason };
  const requested = Number(process.env.STINT_XRK_TIMEOUT_MS ?? 120000);
  const timeout = Number.isFinite(requested) && requested > 0 ? requested : 120000;
  return new Promise((resolveResult) => {
    const child = spawn(converter.python, [converter.script, input, output], { stdio: ["ignore", "ignore", "pipe"] });
    let stderr = "", limit: string | null = null;
    const timer = setTimeout(() => { limit = "XRK conversion timed out"; child.kill("SIGKILL"); }, timeout);
    const sizeCheck = setInterval(() => {
      try { if (statSync(output).size > 200 * 1024 ** 2) { limit = "Converted CSV exceeds 200 MB"; child.kill("SIGKILL"); } } catch { /* Output has not been created yet. */ }
    }, 250);
    const finish = (result: XrkConvertResult) => { clearTimeout(timer); clearInterval(sizeCheck); resolveResult(result); };
    child.stderr.on("data", (chunk) => { stderr = (stderr + String(chunk)).slice(-8192); });
    child.once("error", () => finish({ ok: false, error: "Couldn't start the XRK converter" }));
    child.once("close", (code) => {
      if (limit) return finish({ ok: false, error: limit });
      if (code !== 0) return finish({ ok: false, error: `XRK conversion failed: ${stderr.trim() || `exit ${code}`}` });
      try { const size = statSync(output).size; if (size <= 0 || size > 200 * 1024 ** 2) throw new Error(); }
      catch { return finish({ ok: false, error: "Converter produced no usable CSV" }); }
      finish({ ok: true, csvPath: output });
    });
  });
}
export async function xrkStatus() {
  const status = await resolveXrkConverter();
  return status.ok ? { configured: true, via: status.via } : { configured: false, reason: status.reason };
}
