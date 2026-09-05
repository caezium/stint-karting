import { useEffect, useRef, useState } from "react";
import { createRecorder, createTranscriber, type RecordingHandle, type TranscriberHandle } from "./audio";
export type VoiceState =
  | { kind: "idle" }
  | { kind: "recording"; handle: RecordingHandle }
  | { kind: "preview"; blob: Blob; mime: string; durationMs: number; peaks: number[]; url: string; transcript: string };

/** Own every microphone, recognition session and preview URL for one composer. */
export function useVoiceRecording(transcribe: boolean) {
  const [voice, setVoice] = useState<VoiceState>({ kind: "idle" });
  const [error, setError] = useState<string | null>(null);
  const handle = useRef<RecordingHandle | null>(null);
  const recognition = useRef<TranscriberHandle | null>(null);
  const generation = useRef(0);
  const pending = useRef(false);
  const [starting, setStarting] = useState(false);
  const reset = () => {
    generation.current++;
    handle.current?.cancel(); handle.current = null;
    recognition.current?.stop(); recognition.current = null;
    pending.current = false;
    setStarting(false);
    setVoice({ kind: "idle" });
  };
  useEffect(() => () => {
    generation.current++;
    handle.current?.cancel(); recognition.current?.stop();
  }, []);
  useEffect(() => () => { if (voice.kind === "preview") URL.revokeObjectURL(voice.url); }, [voice]);
  const start = async () => {
    if (pending.current || handle.current) return;
    pending.current = true; setStarting(true); setError(null);
    const version = ++generation.current;
    let recorder: RecordingHandle | null = null;
    try {
      recorder = await createRecorder();
      if (generation.current !== version) { recorder.cancel(); return; }
      handle.current = recorder;
      await recorder.start();
      if (generation.current !== version) { recorder.cancel(); return; }
      if (transcribe) { recognition.current = createTranscriber(); recognition.current?.start(); }
      setVoice({ kind: "recording", handle: recorder });
    } catch (error) {
      recorder?.cancel();
      if (generation.current === version) {
        handle.current = null;
        setError(error instanceof Error ? error.message : "Couldn't access the microphone");
      }
    } finally {
      if (generation.current === version) { pending.current = false; setStarting(false); }
    }
  };
  const stop = async () => {
    if (!handle.current || pending.current) return;
    const recorder = handle.current;
    pending.current = true;
    const version = generation.current;
    const transcript = recognition.current?.text ?? "";
    recognition.current?.stop(); recognition.current = null;
    try {
      const recording = await recorder.stop();
      if (generation.current !== version) return;
      handle.current = null;
      setVoice({ kind: "preview", ...recording, url: URL.createObjectURL(recording.blob), transcript });
    } catch (error) {
      recorder.cancel();
      if (generation.current === version) { handle.current = null; setVoice({ kind: "idle" }); setError(error instanceof Error ? error.message : "Recording failed"); }
    } finally { if (generation.current === version) pending.current = false; }
  };
  return { voice, error, starting, start, stop, reset, clearError: () => setError(null) };
}
