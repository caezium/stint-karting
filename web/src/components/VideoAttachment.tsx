import { useRef, useState } from "react";
import type { Clip } from "@stint/shared";
import { api } from "../lib/api";

/** Attach or restore the media of an existing clip without losing annotations. */
export function VideoAttachment({ clip, onUpdated, onError }: { clip: Clip; onUpdated: (clip: Clip) => void; onError: (message: string) => void }) {
  const [progress, setProgress] = useState<number | null>(null);
  const busy = useRef(false);
  return <label className="absolute top-2 right-2 z-30 pill-light cursor-pointer">
    {progress === null ? clip.videoAvailable ? "Replace video" : clip.videoFilename ? "Restore missing video" : "Attach video" : `Uploading ${Math.round(progress * 100)}%`}
    <input className="sr-only" type="file" aria-label="Attach or replace video" accept=".mp4,.mov,.m4v,.webm,.mkv" disabled={progress !== null} onChange={async (event) => {
      const file = event.target.files?.[0]; event.target.value = "";
      if (!file || busy.current) return;
      busy.current = true; setProgress(0);
      try { const result = await api.uploadClipVideo(clip.id, file, undefined, setProgress); onUpdated(result.clip); }
      catch (error) { onError(error instanceof Error ? error.message : "Video upload failed"); }
      finally { busy.current = false; setProgress(null); }
    }} />
  </label>;
}
