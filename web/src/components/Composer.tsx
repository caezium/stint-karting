import { useEffect, useRef, useState } from "react";
import { fmtClock } from "../lib/format";
import { canRecord, createRecorder, fmtClockMs, canTranscribe, createTranscriber, type RecordingHandle, type TranscriberHandle } from "../lib/audio";
import { isTextComposing } from "../lib/text";

/**
 * Composer.
 *
 * Two modes:
 *   - alwaysOn = true   the bottom record-first prompt in the feedback panel.
 *                       Idle shows flask's "Press ⏎ to Record Feedback /
 *                       or start typing.." Pressing Enter (or clicking the
 *                       prompt) records; clicking "start typing" switches to
 *                       a text input.
 *   - alwaysOn = false  inline reply box, surface-styled, text-only.
 *
 * Voice-note flow:
 *   IDLE -> [Enter/click] -> RECORDING (live waveform, elapsed, stop)
 *        -> [stop]        -> PREVIEW (playback bar, retake, send)
 *        -> [send]        -> POST text? + uploaded audio -> IDLE
 *
 * The composer snapshots the playhead time when you start composing and posts
 * the comment pinned to that moment.
 */

type VoiceSubmit = {
  blob: Blob;
  mime: string;
  durationMs: number;
  peaks: number[];
  transcript?: string;
};

const TX_KEY = "stint:autoTranscribe";

export function CommentComposer({
  t,
  myName,
  onCancel,
  onSubmit,
  onVoiceSubmit,
  placeholder = "Type feedback…",
  autoFocus = false,
  alwaysOn = false,
}: {
  /** Live playhead time; snapshotted when the user starts composing. */
  t: number | null;
  myName: string;
  onCancel?: () => void;
  onSubmit: (body: string, atT: number | null) => Promise<void> | void;
  /** Called when the user finishes a voice note. Body may be empty. */
  onVoiceSubmit?: (body: string, atT: number | null, voice: VoiceSubmit) => Promise<void> | void;
  placeholder?: string;
  autoFocus?: boolean;
  alwaysOn?: boolean;
}) {
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [textMode, setTextMode] = useState(!alwaysOn);
  const [pinnedT, setPinnedT] = useState<number | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [autoTx, setAutoTx] = useState(() => {
    try { return localStorage.getItem(TX_KEY) !== "0"; } catch { return true; }
  });
  const taRef = useRef<HTMLTextAreaElement>(null);
  const txRef = useRef<TranscriberHandle | null>(null);
  const recorderSupported = canRecord();
  const transcribeSupported = canTranscribe();

  type VoiceState =
    | { kind: "idle" }
    | { kind: "recording"; handle: RecordingHandle }
    | { kind: "preview"; blob: Blob; mime: string; durationMs: number; peaks: number[]; url: string; transcript: string };
  const [voice, setVoice] = useState<VoiceState>({ kind: "idle" });

  const toggleAutoTx = () => {
    setAutoTx((v) => {
      const next = !v;
      try { localStorage.setItem(TX_KEY, next ? "1" : "0"); } catch { /* noop */ }
      return next;
    });
  };

  useEffect(() => {
    if (autoFocus) taRef.current?.focus();
  }, [autoFocus]);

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

  // Snapshot the playhead the moment the user commits to composing.
  const snapshot = () => setPinnedT((cur) => (cur === null ? t : cur));

  const enterTextMode = () => {
    snapshot();
    setTextMode(true);
    setTimeout(() => taRef.current?.focus(), 0);
  };

  const reset = () => {
    setBody("");
    setPinnedT(null);
    if (alwaysOn) setTextMode(false);
    autoResize();
  };

  const submitText = async () => {
    const trimmed = body.trim();
    if (!trimmed) return;
    setBusy(true);
    try {
      await onSubmit(trimmed, pinnedT ?? t);
      reset();
    } finally {
      setBusy(false);
    }
  };

  const startRecording = async () => {
    setError(null);
    snapshot();
    try {
      const handle = await createRecorder();
      await handle.start();
      // Kick off live transcription in parallel (best-effort, opt-in).
      if (autoTx && transcribeSupported) {
        txRef.current = createTranscriber();
        txRef.current?.start();
      }
      setVoice({ kind: "recording", handle });
    } catch (e) {
      setError((e as Error).message ?? "Couldn't access the microphone.");
    }
  };

  const stopRecording = async () => {
    if (voice.kind !== "recording") return;
    const r = await voice.handle.stop();
    let transcript = "";
    if (txRef.current) {
      txRef.current.stop();
      // Give the recogniser a tick to flush its final result.
      await new Promise((res) => setTimeout(res, 350));
      transcript = txRef.current.text;
      txRef.current = null;
    }
    const url = URL.createObjectURL(r.blob);
    setVoice({ kind: "preview", blob: r.blob, mime: r.mime, durationMs: r.durationMs, peaks: r.peaks, url, transcript });
  };

  const cancelRecording = () => {
    if (txRef.current) { txRef.current.stop(); txRef.current = null; }
    if (voice.kind === "recording") voice.handle.cancel();
    if (voice.kind === "preview") URL.revokeObjectURL(voice.url);
    setVoice({ kind: "idle" });
    setPinnedT(null);
  };

  const submitVoice = async () => {
    if (voice.kind !== "preview") return;
    if (!onVoiceSubmit) { setError("Voice notes aren't wired up here."); return; }
    setBusy(true);
    try {
      await onVoiceSubmit(body.trim(), pinnedT ?? t, {
        blob: voice.blob,
        mime: voice.mime,
        durationMs: voice.durationMs,
        peaks: voice.peaks,
        transcript: voice.transcript || undefined,
      });
      URL.revokeObjectURL(voice.url);
      setVoice({ kind: "idle" });
      reset();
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
            {t === null ? "General" : <>at <span className="font-mono tabular text-foreground">{fmtClock(t)}</span></>}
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

  // ----- Always-on record-first composer (flask) -----
  const showTextInput = (textMode || voice.kind === "preview") && voice.kind !== "recording";

  return (
    <div className="relative rounded-2xl bg-foreground/[0.04] border border-foreground/[0.07] px-3.5 py-3 transition-colors">
      {/* Settings popover (auto-transcribe toggle) */}
      {showSettings && (
        <>
          <div className="fixed inset-0 z-30" onClick={() => setShowSettings(false)} />
          <div className="absolute bottom-full right-0 mb-2 z-40 glass-menu w-64 p-2 anim-fade">
            <button
              onClick={() => { if (transcribeSupported) toggleAutoTx(); }}
              disabled={!transcribeSupported}
              className="w-full flex items-center gap-2.5 px-2 py-1.5 rounded-lg hover:bg-foreground/8 transition text-left disabled:opacity-50 disabled:hover:bg-transparent"
            >
              <span className="text-muted-foreground">
                <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round"><path d="M8 2v8M5.5 4.5v3M10.5 4.5v3M3 6.5v1M13 6.5v1M5 12.5h6"/></svg>
              </span>
              <span className="flex-1 min-w-0">
                <span className="block text-[13px] text-foreground leading-tight">Transcribe voice notes</span>
                <span className="block text-[11px] text-muted-foreground leading-tight">
                  {transcribeSupported ? "Uses your browser's speech recognition" : "Not supported in this browser"}
                </span>
              </span>
              <span className={`shrink-0 w-8 h-[18px] rounded-full transition-colors relative ${autoTx && transcribeSupported ? "bg-success/80" : "bg-foreground/15"}`}>
                <span className={`absolute top-[2px] w-[14px] h-[14px] rounded-full bg-foreground transition-all ${autoTx && transcribeSupported ? "left-[16px]" : "left-[2px]"}`} />
              </span>
            </button>
          </div>
        </>
      )}

      {voice.kind === "recording" && (
        <RecordingRow handle={voice.handle} onStop={stopRecording} onCancel={cancelRecording} transcribing={autoTx && transcribeSupported} />
      )}

      {voice.kind === "preview" && (
        <PreviewRow
          url={voice.url}
          peaks={voice.peaks}
          durationMs={voice.durationMs}
          transcript={voice.transcript}
          onRetake={() => { URL.revokeObjectURL(voice.url); setVoice({ kind: "idle" }); void startRecording(); }}
          onDiscard={cancelRecording}
        />
      )}

      {/* Idle, record-first prompt */}
      {voice.kind === "idle" && !textMode && (
        <div
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === "Enter") { e.preventDefault(); recorderSupported ? void startRecording() : enterTextMode(); }
          }}
          className="outline-none"
        >
          <div className="flex items-center justify-between">
            <button
              onClick={() => (recorderSupported ? void startRecording() : enterTextMode())}
              className="flex items-center gap-2 text-[13px] text-foreground/90 hover:text-foreground transition"
            >
              <span className="w-2 h-2 rounded-full bg-destructive shrink-0" />
              <span>
                Press <span className="kbd">⏎</span> to <span className="font-medium">Record Feedback</span>
              </span>
            </button>
            <button
              onClick={() => setShowSettings((v) => !v)}
              className={`icon-btn !w-7 !h-7 ${autoTx && transcribeSupported ? "text-foreground" : ""}`}
              title="Recording settings"
              aria-label="Recording settings"
            >
              <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3">
                <circle cx="8" cy="8" r="2" />
                <path d="M8 1.5v1.6M8 12.9v1.6M3.4 3.4l1.1 1.1M11.5 11.5l1.1 1.1M1.5 8h1.6M12.9 8h1.6M3.4 12.6l1.1-1.1M11.5 4.5l1.1-1.1" strokeLinecap="round" />
              </svg>
            </button>
          </div>
          <button
            onClick={enterTextMode}
            className="mt-1 text-[13px] text-muted-foreground hover:text-foreground transition"
          >
            or start typing..
          </button>
        </div>
      )}

      {/* Text input (typed feedback or an optional note over a voice preview) */}
      {showTextInput && (
        <div className="flex items-end gap-2">
          <textarea
            ref={taRef}
            value={body}
            onChange={(e) => { setBody(e.target.value); autoResize(); }}
            onKeyDown={(e) => {
              if (isTextComposing(e)) return;
              if (e.key === "Escape" && voice.kind !== "preview" && !body.trim()) { e.preventDefault(); setTextMode(false); setPinnedT(null); }
              if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                e.preventDefault();
                if (voice.kind === "preview") void submitVoice(); else void submitText();
              }
            }}
            onBlur={() => { if (voice.kind === "idle" && !body.trim()) { setTextMode(false); setPinnedT(null); } }}
            placeholder={voice.kind === "preview" ? "Add a note (optional)…" : placeholder}
            dir="auto"
            className="bare-input text-[14px] resize-none py-1"
            rows={1}
            autoFocus
          />
          {voice.kind === "idle" && recorderSupported && (
            <button type="button" onClick={() => void startRecording()} className="icon-btn shrink-0" title="Record a voice note" aria-label="Record a voice note">
              <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                <rect x="5" y="1.5" width="4" height="7" rx="2"/>
                <path d="M2.5 7 a 4.5 4.5 0 0 0 9 0"/>
                <path d="M7 11.5 V 13"/>
              </svg>
            </button>
          )}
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

      {/* Pin chip — where this feedback will attach */}
      {(pinnedT ?? (textMode ? t : null)) !== null && voice.kind !== "recording" && (
        <div className="mt-1.5 text-[11px] text-muted-foreground flex items-center gap-1.5">
          <span className="lozenge !text-[10px] !py-0">@ <span className="font-mono tabular ml-0.5">{fmtClock(pinnedT ?? t)}</span></span>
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
  transcribing = false,
}: {
  handle: RecordingHandle;
  onStop: () => void;
  onCancel: () => void;
  transcribing?: boolean;
}) {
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
      const buf = handle.sample;
      const barCount = Math.floor(w / 3);
      for (let i = 0; i < barCount; i++) {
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
      <button onClick={onCancel} className="text-[11px] text-muted-foreground hover:text-foreground" title="Discard">Cancel</button>
      <canvas ref={canvasRef} className="flex-1 h-6" />
      {transcribing && (
        <span className="text-[10px] text-muted-foreground shrink-0 flex items-center gap-1" title="Transcribing your voice note">
          <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M8 2v8M5.5 4.5v3M10.5 4.5v3M3 6.5v1M13 6.5v1"/></svg>
        </span>
      )}
      <span className="text-[11px] font-mono tabular text-muted-foreground shrink-0 w-10 text-right">{fmtClockMs(elapsed)}</span>
      <button
        onClick={onStop}
        className="w-7 h-7 rounded-full bg-foreground text-background flex items-center justify-center shrink-0 hover:opacity-90 transition"
        title="Stop" aria-label="Stop recording"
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
  transcript,
  onRetake,
  onDiscard,
}: {
  url: string;
  peaks: number[];
  durationMs: number;
  transcript?: string;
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

  const src = peaks.length > 0 ? peaks : new Array(48).fill(0.25);
  const step = Math.max(1, Math.ceil(src.length / 56));
  const bars = src.filter((_, i) => i % step === 0);

  return (
    <div className="pb-2 mb-2 border-b border-foreground/10">
      <div className="flex items-center gap-2.5">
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
        <div className="flex items-center flex-1 min-w-0 gap-[2px] h-7 cursor-pointer"
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            const f = (e.clientX - r.left) / r.width;
            const a = audioRef.current;
            if (a && durationMs > 0) a.currentTime = (f * durationMs) / 1000;
          }}
        >
          {bars.map((p, i, arr) => {
            const filled = i / arr.length <= playPct;
            const h = Math.max(2, p * 24);
            return (
              <span key={i} className="flex-1" style={{ minWidth: 1, height: h, background: filled ? "hsl(var(--foreground))" : "hsl(var(--foreground) / 0.25)", borderRadius: 1 }} />
            );
          })}
        </div>
        <span className="text-[11px] font-mono tabular text-muted-foreground shrink-0 w-10 text-right">{fmtClockMs(currentMs > 0 ? currentMs : durationMs)}</span>
        <button onClick={onRetake} className="text-[11px] text-muted-foreground hover:text-foreground transition shrink-0" title="Re-record">Retake</button>
        <button onClick={onDiscard} className="text-[11px] text-muted-foreground hover:text-destructive transition shrink-0" title="Discard">✕</button>
      </div>
      {transcript && (
        <div dir="auto" className="mt-2 text-[13px] text-foreground/90 leading-snug whitespace-pre-wrap">
          {transcript}
        </div>
      )}
    </div>
  );
}
