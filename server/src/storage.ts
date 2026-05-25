import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));

export const DATA_DIR = resolve(__dirname, "..", "data");
export const VIDEO_DIR = resolve(DATA_DIR, "videos");
export const THUMB_DIR = resolve(DATA_DIR, "thumbs");

mkdirSync(VIDEO_DIR, { recursive: true });
mkdirSync(THUMB_DIR, { recursive: true });
