import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));

export const DATA_DIR = process.env.STINT_DATA_DIR
  ? resolve(process.env.STINT_DATA_DIR)
  : resolve(__dirname, "..", "data");
export const VIDEO_DIR = resolve(DATA_DIR, "videos");
export const THUMB_DIR = resolve(DATA_DIR, "thumbs");
export const AUDIO_DIR = resolve(DATA_DIR, "audio");
export const TELEMETRY_DIR = resolve(DATA_DIR, "telemetry");
export const UPLOAD_DIR = resolve(DATA_DIR, "uploads");

mkdirSync(VIDEO_DIR, { recursive: true });
mkdirSync(THUMB_DIR, { recursive: true });
mkdirSync(AUDIO_DIR, { recursive: true });
mkdirSync(TELEMETRY_DIR, { recursive: true });
mkdirSync(UPLOAD_DIR, { recursive: true });
