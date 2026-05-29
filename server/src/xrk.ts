/**
 * XRK binary → CSV bridge.
 *
 * AIM RaceStudio's `.xrk` / `.xrz` / `.drk` files are a proprietary tagged
 * binary format. The only viable reader is the `libxrk` Python package
 * (cross-platform native wheels). We bundle the user's `xrk_convert.py`
 * (adapted from OpenLap-v2) and shell out to it.
 *
 * Resolution order for the Python interpreter:
 *   1. `STINT_XRK_PYTHON` env var (explicit path to a python with libxrk)
 *   2. `STINT_XRK_VENV` env var (path to a venv root; we'll use `bin/python`)
 *   3. Probe a handful of standard locations on the Desktop:
 *        - ~/Desktop/OpenLap-v2/.venv/bin/python
 *        - ~/Desktop/OpenLap/.venv/bin/python
 *        - ~/Desktop/openlap-engine/.venv/bin/python
 *      and accept the first one whose `python -c "import libxrk"` succeeds.
 *   4. `python3` on PATH iff its `import libxrk` succeeds.
 *
 * The conversion script path defaults to `<server>/scripts/xrk_convert.py`
 * shipped in the Stint repo; override with STINT_XRK_SCRIPT if you want to
 * point at a different copy.
 *
 * Detection is cached for the lifetime of the process — if you install
 * libxrk after starting Stint, restart the server.
 */

import { spawn, execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { homedir } from "node:os";

const __dirname = dirname(fileURLToPath(import.meta.url));

export const XRK_EXTENSIONS = [".xrk", ".xrz", ".drk"] as const;

export function isXrkExtension(name: string): boolean {
  const lower = name.toLowerCase();
  return XRK_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

const DEFAULT_SCRIPT_PATH = resolve(__dirname, "..", "scripts", "xrk_convert.py");

type Resolution =
  | { ok: true; python: string; script: string; via: string }
  | { ok: false; reason: string };

let _resolved: Resolution | null = null;

function tryImportLibxrk(python: string): boolean {
  try {
    execFileSync(python, ["-c", "import libxrk"], {
      stdio: ["ignore", "ignore", "pipe"],
      timeout: 10_000,
    });
    return true;
  } catch {
    return false;
  }
}

export function resolveXrkConverter(): Resolution {
  if (_resolved) return _resolved;

  const script = process.env.STINT_XRK_SCRIPT || DEFAULT_SCRIPT_PATH;
  if (!existsSync(script)) {
    _resolved = { ok: false, reason: `xrk_convert.py not found at ${script}` };
    return _resolved;
  }

  const tried: string[] = [];

  function check(python: string, via: string): Resolution | null {
    if (!python || tried.includes(python)) return null;
    tried.push(python);
    if (!existsSync(python)) return null;
    if (!tryImportLibxrk(python)) return null;
    return { ok: true, python, script, via };
  }

  if (process.env.STINT_XRK_PYTHON) {
    const got = check(process.env.STINT_XRK_PYTHON, "STINT_XRK_PYTHON");
    if (got) return (_resolved = got);
  }
  if (process.env.STINT_XRK_VENV) {
    const got = check(join(process.env.STINT_XRK_VENV, "bin", "python"), "STINT_XRK_VENV");
    if (got) return (_resolved = got);
  }

  const desktop = join(homedir(), "Desktop");
  for (const sub of ["OpenLap-v2", "OpenLap", "openlap-engine", "stint"]) {
    const cand = join(desktop, sub, ".venv", "bin", "python");
    const got = check(cand, `auto:${sub}/.venv`);
    if (got) return (_resolved = got);
  }
  // Last resort: a python3 on PATH that happens to have libxrk.
  for (const exe of ["python3", "python3.13", "python3.12", "python3.11", "python3.10"]) {
    const got = check(exe, `path:${exe}`);
    if (got) return (_resolved = got);
  }

  _resolved = {
    ok: false,
    reason:
      "No Python with libxrk found. Either install libxrk somewhere and set " +
      "STINT_XRK_PYTHON=/path/to/that/python, or drop the converted CSV " +
      "from OpenLap-v2 / RaceStudio's export feature directly.",
  };
  return _resolved;
}

export type XrkConvertResult = { ok: true; csvPath: string } | { ok: false; error: string };

/**
 * Run xrk_convert.py on an XRK file. Returns the CSV path on success or a
 * descriptive error on failure. We DO NOT delete the source .xrk afterwards —
 * keep it around so the user can re-convert with a newer libxrk later.
 */
export function convertXrk(xrkPath: string, csvPath: string): Promise<XrkConvertResult> {
  return new Promise((resolveP) => {
    const r = resolveXrkConverter();
    if (!r.ok) {
      resolveP({ ok: false, error: r.reason });
      return;
    }
    const child = spawn(r.python, [r.script, xrkPath, csvPath], {
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stderr = "";
    child.stderr.on("data", (b) => { stderr += b.toString(); });
    child.on("error", (err) => {
      resolveP({ ok: false, error: `Couldn't spawn converter: ${err.message}` });
    });
    child.on("close", (code) => {
      if (code === 0) {
        resolveP({ ok: true, csvPath });
        return;
      }
      // Code 3 = libxrk missing; code 4 = file unreadable; others = generic.
      const friendly =
        code === 3
          ? "libxrk isn't installed for the configured Python. " + stderr.trim()
          : code === 4
            ? `The .xrk file has no readable channels. ${stderr.trim()}`.trim()
            : `Conversion failed (exit ${code}). ${stderr.trim()}`.trim();
      resolveP({ ok: false, error: friendly });
    });
  });
}

/** Re-export the current resolution status for the /api/health-style debug UI. */
export function xrkStatus(): { configured: boolean; python?: string; via?: string; reason?: string } {
  const r = resolveXrkConverter();
  if (r.ok) return { configured: true, python: r.python, via: r.via };
  return { configured: false, reason: r.reason };
}
