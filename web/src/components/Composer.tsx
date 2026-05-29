import { useEffect, useRef, useState } from "react";
import { fmtTime } from "../lib/format";
import { canRecord, createRecorder, fmtClockMs, type RecordingHandle } from "../lib/audio";
import { isTextComposing } from "../lib/text";

/**
 * Composer.
 *
 * Two modes:
 *   - alwaysOn = true   the bottom "Type Feedback.." pill in the feedback panel.
 *                       Always visible; can be a text comment OR a voice note.
 *   - alwaysOn = false  inline reply box, surface-styled.
 *
 * Voice-note flow:
 *   IDLE -> [click mic] -> RECORDING (live waveform, elapsed time, stop)
 *        -> [click stop] -> PREVIEW (playback bar, retake, send)
 *        -> [click send] -> POST text? + uploaded audio -> IDLE
 */

type VoiceSubmit = {
  blob: Blob;
  mime: string;
  durationMs: number;
  peaks: number[];
};

export function CommentComposer({
  t,
  myName,
  onCancel,
  onSubmit,
  onVoiceSubmit,
  onFocus,
  placeholder = "Type Feedback..",
  autoFocus = false,
  alwaysOn = false,
}: {
  t: number | null;
  myName: string;
  onCancel?: () => void;
  onSubmit: (body: string) => Promise<void> | void;
  /** Called when the user finishes a voice note. Body may be empty. */
  onVoiceSubmit?: (body: string, voice: VoiceSubmit) => Promise<void> | void;
  onFocus?: () => void;
  placeholder?: string;
  autoFocus?: boolean;
  alwaysOn?: boolean;
}) {
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const taRef = useRef<HTMLTextAreaElement>(null);
  const recorderSupported = canRecord();

  // ----- Voice state -----
  type VoiceState =
    | { kind: "idle" }
    | { kind: "recording"; handle: RecordingHandle }
    | { kind: "preview"; blob: Blob; mime: string; durationMs: number; peaks: number[]; url: string };
  const [voice, setVoice] = useState<VoiceState>({ kind: "idle" });

  useEffect(() => {
    if (autoFocus) taRef.current?.focus();
  }, [autoFocus]);

  // Tear down the preview audio URL when state changes away from preview.
  useEffect(() => {
    return () => {
      if (voice.kind === "preview") URL.revokeObjectURL(voice.url);
    };
  }, [voice]);

  const autoResize = () => {
    const el = taRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = Math.min(160, el.scrollHeight) + "px";
  };

  const submitText = async () => {
    const trimmed = body.trim();
    if (!trimmed) return;
    setBusy(true);
    try {
      await onSubmit(trimmed);
      setBody("");
      autoResize();
    } finally {
      setBusy(false);
    }
  };

  const startRecording = async () => {
    setError(null);
    try {
      const handle = await createRecorder();
      await handle.start();
      setVoice({ kind: "recording", handle });
    } catch (e) {
      setError((e as Error).message ?? "Couldn't access the microphone.");
    }
  };

  const stopRecording = async () => {
    if (voice.kind !== "recording") return;
    const r = await voice.handle.stop();
    const url = URL.createObjectURL(r.blob);
    setVoice({ kind: "preview", blob: r.blob, mime: r.mime, durationMs: r.durationMs, peaks: r.peaks, url });
  };

  const cancelRecording = () => {
    if (voice.kind === "recording") voice.handle.cancel();
    if (voice.kind === "preview") URL.revokeObjectURL(voice.url);
    setVoice({ kind: "idle" });
  };

  const submitVoice = async () => {
    if (voice.kind !== "preview") return;
    if (!onVoiceSubmit) {
      setError("Voice notes aren't wired up here.");
      return;
    }
    setBusy(true);
    try {
      await onVoiceSubmit(body.trim(), {
        blob: voice.blob,
        mime: voice.mime,
        durationMs: voice.durationMs,
        peaks: voice.peaks,
      });
      setBody("");
      URL.revokeObjectURL(voice.url);
      setVoice({ kind: "idle" });
      autoResize();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  // ----- Inline (non-alwaysOn) reply box: text-only, simpler chrome. -----
  if (!alwaysOn) {
    return (
      <div className="surface px-3 py-2">
        <textarea
          ref={taRef}
          value={body}
          onChange={(e) => { setBody(e.target.value); autoResize(); }}
          onKeyDown={(e) => {
            if (isTextComposing(e)) return;
            if (e.key === "Escape") { e.preventDefault(); onCancel?.(); }
            else if ((e.metaKey || e.ctrlKey) && e.key === "Enter") { e.preventDefault(); submitText(); }
          }}
          placeholder={placeholder}
          dir="auto"
          className="bare-input text-[14px] resize-none"
          rows={1}
        />
        <div className="flex items-center justify-between mt-1.5 text-[11px] text-muted-foreground">
          <span>
            {t === null ? "General" : <>at <span className="font-mono tabular text-foreground">{fmtTime(t)}</span></>}
            <span className="mx-1.5">·</span>
            <span>{myName}</span>
          </span>
          <div className="flex items-center gap-2">
            {onCancel && <button onClick={onCancel} className="hover:text-foreground transition">esc</button>}
            <button onClick={submitText} disabled={busy || !body.trim()} className="pill-light !py-1 !px-3">
              {busy ? "…" : "Post"}
            </button>
          </div>
        </div>
      </div>
    );
  }

  // ----- Always-on bottom composer -----
  return (
    <div className="surface rounded-2xl px-3 py-2.5">
      {/* Voice-recording UI replaces the textarea while active */}
      {voice.kind === "recording" && (
        <RecordingRow handle={voice.handle} onStop={stopRecording} onCancel={cancelRecording} />
      )}

      {/* Preview UI sits ABOVE the textarea after stop */}
      {voice.kind === "preview" && (
        <PreviewRow
          url={voice.url}
          peaks={voice.peaks}
          durationMs={voice.durationMs}
          onRetake={() => {
            URL.revokeObjectURL(voice.url);
            setVoice({ kind: "idle" });
            void startRecording();
          }}
          onDiscard={cancelRecording}
        />
      )}

      {/* Text input — hidden during recording (no reason to type with the mic open) */}
      {voice.kind !== "recording" && (
        <div className="flex items-end gap-2">
          <textarea
            ref={taRef}
            value={body}
            onChange={(e) => { setBody(e.target.value); autoResize(); }}
            onFocus={() => onFocus?.()}
            onKeyDown={(e) => {
              if (isTextComposing(e)) return;
              if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                e.preventDefault();
                if (voice.kind === "preview") void submitVoice();
                else void submitText();
              }
            }}
            placeholder={voice.kind === "preview" ? "Add a note (optional)…" : placeholder}
            dir="auto"
            className="bare-input text-[14px] resize-none py-1"
            rows={1}
          />
          {/* Mic button — flask's signature affordance */}
          {voice.kind === "idle" && recorderSupported && (
            <button
              type="button"
              onClick={startRecording}
              className="icon-btn shrink-0"
              title="Record a voice note"
              aria-label="Record a voice note"
            >
              <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                <rect x="5" y="1.5" width="4" height="7" rx="2"/>
                <path d="M2.5 7 a 4.5 4.5 0 0 0 9 0"/>
                <path d="M7 11.5 V 13"/>
              </svg>
            </button>
          )}
          {/* Send button: shown when there's text OR an audio preview ready */}
          {(body.trim().length > 0 || voice.kind === "preview") && (
            <button
              onClick={voice.kind === "preview" ? submitVoice : submitText}
              disabled={busy || (voice.kind !== "preview" && !body.trim())}
              className="pill-light !py-1 !px-3 shrink-0"
            >
              {busy ? "…" : "Send"}
            </button>
          )}
        </div>
      )}

      {/* Pin chip — appears when t is set */}
      {t !== null && voice.kind === "idle" && (
        <div className="mt-1.5 text-[11px] text-muted-foreground flex items-center gap-1.5">
          <span className="lozenge !text-[10px] !py-0">@ <span className="font-mono tabular ml-0.5">{fmtTime(t)}</span></span>
          <span>·</span>
          <span>{myName}</span>
        </div>
      )}

      {error && (
        <div className="mt-1.5 text-[11px] text-destructive flex items-center justify-between">
          <span>{error}</span>
          <button onClick={() => setError(null)} className="text-muted-foreground hover:text-foreground">✕</button>
        </div>
      )}
    </div>
  );
}

// ----- Helpers -----

function RecordingRow({
  handle,
  onStop,
  onCancel,
}: {
  handle: RecordingHandle;
  onStop: () => void;
  onCancel: () => void;
}) {
  // Drive a canvas oscilloscope from handle.sample (Uint8Array, 128 = silent).
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [elapsed, setElapsed] = useState(0);

  useEffect(() => {
    const c = canvasRef.current;
    if (!c) return;
    const ctx = c.getContext("2d");
    if (!ctx) return;
    const dpr = window.devicePixelRatio || 1;
    const w = c.clientWidth;
    const h = c.clientHeight;
    c.width = w * dpr;
    c.height = h * dpr;
    ctx.scale(dpr, dpr);

    let raf = 0;
    function paint() {
      ctx!.clearRect(0, 0, w, h);
      ctx!.fillStyle = "hsl(var(--foreground))";
      // Render a packed bar chart from the current sample buffer. Bars are
      // small + tightly spaced so it reads like flask's live waveform pill.
      const buf = handle.sample;
      const barCount = Math.floor(w / 3);
      for (let i = 0; i < barCount; i++) {
        // sample at evenly-spaced indices
        const idx = Math.floor((i / barCount) * buf.length);
        const v = Math.abs(buf[idx]! - 128) / 128;
        const bh = Math.max(2, v * h * 0.9);
        ctx!.fillRect(i * 3, (h - bh) / 2, 2, bh);
      }
      setElapsed(handle.elapsedMs);
      raf = requestAnimationFrame(paint);
    }
    paint();
    return () => cancelAnimationFrame(raf);
  }, [handle]);

  return (
    <div className="flex items-center gap-3 pl-1 py-1">
      <span className="w-2 h-2 rounded-full bg-destructive animate-pulse shrink-0" aria-label="Recording" />
      <button
        onClick={onCancel}
        className="text-[11px] text-muted-foreground hover:text-foreground"
        title="Discard"
      >
        Cancel
      </button>
      <canvas ref={canvasRef} className="flex-1 h-6" />
      <span className="text-[11px] font-mono tabular text-muted-foreground shrink-0 w-10 text-right">
        {fmtClockMs(elapsed)}
      </span>
      <button
        onClick={onStop}
        className="w-7 h-7 rounded-full bg-foreground text-background flex items-center justify-center shrink-0 hover:opacity-90 transition"
        title="Stop"
        aria-label="Stop recording"
      >
        <svg width="10" height="10" viewBox="0 0 10 10" fill="currentColor" aria-hidden><rect x="1.5" y="1.5" width="7" height="7" rx="1"/></svg>
      </button>
    </div>
  );
}

function PreviewRow({
  url,
  peaks,
  durationMs,
  onRetake,
  onDiscard,
}: {
  url: string;
  peaks: number[];
  durationMs: number;
  onRetake: () => void;
  onDiscard: () => void;
}) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [currentMs, setCurrentMs] = useState(0);

  useEffect(() => {
    const a = audioRef.current;
    if (!a) return;
    const onT = () => setCurrentMs(a.currentTime * 1000);
    const onP = () => setPlaying(true);
    const onPa = () => setPlaying(false);
    const onE = () => { setPlaying(false); setCurrentMs(0); };
    a.addEventListener("timeupdate", onT);
    a.addEventListener("play", onP);
    a.addEventListener("pause", onPa);
    a.addEventListener("ended", onE);
    return () => {
      a.removeEventListener("timeupdate", onT);
      a.removeEventListener("play", onP);
      a.removeEventListener("pause", onPa);
      a.removeEventListener("ended", onE);
    };
  }, []);

  const toggle = () => {
    const a = audioRef.current;
    if (!a) return;
    if (a.paused) void a.play().catch(() => undefined);
    else a.pause();
  };

  const playPct = durationMs > 0 ? currentMs / durationMs : 0;

  return (
    <div className="flex items-center gap-2.5 pb-2 mb-2 border-b border-border">
      <audio ref={audioRef} src={url} preload="metadata" />
      <button
        onClick={toggle}
        className="w-7 h-7 rounded-full flex items-center justify-center bg-foreground/15 hover:bg-foreground/25 text-foreground shrink-0 transition"
        title={playing ? "Pause" : "Play"}
      >
        {playing ? (
          <svg width="10" height="10" viewBox="0 0 10 10" fill="currentColor" aria-hidden><rect x="1.5" y="1" width="2.5" height="8" rx="0.4"/><rect x="6" y="1" width="2.5" height="8" rx="0.4"/></svg>
        ) : (
          <svg width="10" height="10" viewBox="0 0 10 10" fill="currentColor" aria-hidden><path d="M2 1.5 L9 5 L2 8.5 Z"/></svg>
        )}
      </button>
      <div className="flex items-center flex-1 gap-[2px] h-7 cursor-pointer"
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          const f = (e.clientX - r.left) / r.width;
          const a = audioRef.current;
          if (a && durationMs > 0) a.currentTime = (f * durationMs) / 1000;
        }}
      >
        {(peaks.length > 0 ? peaks : new Array(60).fill(0.25)).map((p, i, arr) => {
          const filled = i / arr.length <= playPct;
          const h = Math.max(2, p * 24);
          return (
            <span
              key={i}
              style={{
                width: 2,
                height: h,
                background: filled ? "hsl(var(--foreground))" : "hsl(var(--foreground) / 0.25)",
                borderRadius: 1,
              }}
            />
          );
        })}
      </div>
      <span className="text-[11px] font-mono tabular text-muted-foreground shrink-0 w-10 text-right">
        {fmtClockMs(currentMs > 0 ? currentMs : durationMs)}
      </span>
      <button onClick={onRetake} className="text-[11px] text-muted-foreground hover:text-foreground transition shrink-0" title="Re-record">
        Retake
      </button>
      <button onClick={onDiscard} className="text-[11px] text-muted-foreground hover:text-destructive transition shrink-0" title="Discard">
        ✕
      </button>
    </div>
  );
}
