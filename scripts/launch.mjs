#!/usr/bin/env node
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const [major, minor] = process.versions.node.split(".").map(Number);
if (major < 22 || (major === 22 && minor < 16)) {
  console.error("Stint needs Node.js 22.16 or newer."); process.exit(1);
}
function run(command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: root, stdio: "inherit" });
    child.once("error", reject);
    child.once("exit", (code, signal) => code === 0 ? resolve() : reject(new Error(`${command} stopped (${signal ?? code})`)));
  });
}
try {
  if (!existsSync(join(root, "node_modules", ".package-lock.json"))) await run("npm", ["ci"]);
  await run("npm", ["run", "build"]);
  console.log("Opening Stint locally. Keep this Terminal window open; press Control-C to stop.");
  const child = spawn(process.execPath, ["--env-file-if-exists=.env.local", "server/dist/index.js"], {
    cwd: root, env: { ...process.env, HOST: "127.0.0.1" }, stdio: ["inherit", "pipe", "inherit"],
  });
  let opened = false, output = "";
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk) => {
    process.stdout.write(chunk); output = (output + chunk).slice(-4096);
    const address = /stint server listening on (http:\/\/127\.0\.0\.1:\d+)/.exec(output)?.[1];
    if (opened || !address) return;
    opened = true;
    if (process.platform === "darwin" && process.env.STINT_NO_OPEN !== "1") {
      const browser = spawn("open", [address], { stdio: "ignore" });
      browser.on("error", () => console.error(`Open ${address} in your browser.`));
    }
  });
  const stop = () => child.kill("SIGTERM");
  process.once("SIGINT", stop); process.once("SIGTERM", stop);
  const code = await new Promise((resolve, reject) => { child.once("error", reject); child.once("exit", (code) => resolve(code ?? 1)); });
  process.removeListener("SIGINT", stop); process.removeListener("SIGTERM", stop);
  process.exitCode = code;
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1;
}
