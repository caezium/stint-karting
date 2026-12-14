/**
 * Voice-note plumbing — recording, peak extraction, mime negotiation.
 *
 * Recording strategy lifted from the cross-browser MediaRecorder writeups:
 *   - Try a small list of MIME types in priority order, pick the first
 *     isTypeSupported. Default falls through to whatever the browser hands us.
 *   - Always derive the final Blob's `type` from `recorder.mimeType`.
 *   - Don't push bitrate above ~128 kbps; that breaks Safari decoding.
 *   - Web Audio's AnalyserNode is created from the same MediaStream so we can
 *     paint a live amplitude waveform while the user records.
 *
 * Peak extraction for playback is done client-side via `decodeAudioData` once
 * the file is ready; we then downsample to N buckets and round to 0..1 floats
 * so it can be shipped to the server inline with the audio blob.
 */

export type RecordingHandle = {
  start: () => Promise<void>;
  stop: () => Promise<{ blob: Blob; mime: string; durationMs: number; peaks: number[] }>;
  cancel: () => void;
  /** Most recent time-domain sample buffer (Uint8Array, 0..255), 128 = silent. */
  readonly sample: Uint8Array;
  /** Elapsed time in ms while recording. */
  readonly elapsedMs: number;
  readonly bytesRecorded: number;
};

/** Pick the first MediaRecorder-supported mime, preferring opus-in-webm. */
export function pickRecorderMime(): string {
  const candidates = [
    "audio/webm;codecs=opus",
    "audio/ogg;codecs=opus",
    "audio/webm",
    "audio/mp4",
  ];
  for (const t of candidates) {
    if (typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(t)) return t;
  }
  return "";
}

/** True iff the browser can record voice via MediaRecorder + getUserMedia. */
export function canRecord(): boolean {
  return (
    typeof navigator !== "undefined" &&
    !!navigator.mediaDevices &&
    typeof navigator.mediaDevices.getUserMedia === "function" &&
    typeof window !== "undefined" &&
    typeof window.MediaRecorder !== "undefined"
  );
}

/**
 * Start a voice recording session. Returns a handle with start/stop/cancel +
 * an exposed `sample` buffer that updates ~60fps during recording for live
 * waveform painting.
 */
export async function createRecorder(): Promise<RecordingHandle> {
  if (!canRecord()) throw new Error("This browser can't record audio.");
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: false } });
  let ctx: AudioContext | undefined;
  let recorder: MediaRecorder | undefined;
  let raf = 0;
  let stopped = false;
  const cleanup = () => {
    cancelAnimationFrame(raf);
    stream.getTracks().forEach((track) => track.stop());
    if (ctx && ctx.state !== "closed") void ctx.close().catch(() => undefined);
  };
  try {
    const mime = pickRecorderMime();
    recorder = new MediaRecorder(stream, mime ? { mimeType: mime, audioBitsPerSecond: 128000 } : undefined);
    const active = recorder;
    ctx = new AudioContext();
    if (ctx.state === "suspended") await ctx.resume();
    const source = ctx.createMediaStreamSource(stream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    source.connect(analyser);
    const sample = new Uint8Array(analyser.fftSize);
    const chunks: Blob[] = [], peaks: number[] = [];
    let started = 0, ended = 0, lastPeakTime = 0, bytesRecorded = 0;
    active.addEventListener("dataavailable", (event) => { if (event.data.size) { chunks.push(event.data); bytesRecorded += event.data.size; } });
    const tick = (now: number) => {
      analyser.getByteTimeDomainData(sample);
      if (now - lastPeakTime >= 50) {
        let peak = 0;
        for (const value of sample) peak = Math.max(peak, Math.abs(value - 128) / 128);
        peaks.push(peak); lastPeakTime = now;
      }
      if (!stopped) raf = requestAnimationFrame(tick);
    };
    return {
      sample,
      get elapsedMs() { return started ? (ended || performance.now()) - started : 0; },
      get bytesRecorded() { return bytesRecorded; },
      start: async () => {
        try { active.start(100); started = performance.now(); raf = requestAnimationFrame(tick); }
        catch (error) { cleanup(); throw error; }
      },
      stop: () => new Promise((resolve, reject) => {
        if (stopped || active.state === "inactive") { cleanup(); reject(new Error("Recording has already stopped")); return; }
        stopped = true; ended = performance.now();
        active.addEventListener("stop", () => {
          cleanup();
          const type = active.mimeType || mime || "audio/webm";
          resolve({ blob: new Blob(chunks, { type }), mime: type, durationMs: ended - started, peaks: resamplePeaks(peaks, 120) });
        }, { once: true });
        active.addEventListener("error", () => { cleanup(); reject(new Error("Recording failed")); }, { once: true });
        active.stop();
        // Release the microphone immediately, even if the browser delays 'stop'.
        cleanup();
      }),
      cancel: () => { stopped = true; if (active.state !== "inactive") active.stop(); cleanup(); },
    };
  } catch (error) {
    if (recorder && recorder.state !== "inactive") recorder.stop();
    cleanup();
    throw error;
  }
}

/** Downsample an array of peaks to exactly `n` buckets via max-pooling. */
export function resamplePeaks(src: number[], n: number): number[] {
  if (src.length === 0) return new Array(n).fill(0);
  if (src.length <= n) {
    // Stretch: nearest-neighbour. Acceptable for short recordings.
    return Array.from({ length: n }, (_, i) =>
      src[Math.floor((i / n) * src.length)] ?? 0,
    );
  }
  const out: number[] = [];
  const bucketSize = src.length / n;
  for (let i = 0; i < n; i++) {
    const a = Math.floor(i * bucketSize);
    const b = Math.floor((i + 1) * bucketSize);
    let max = 0;
    for (let j = a; j < b; j++) {
      const v = src[j] ?? 0;
      if (v > max) max = v;
    }
    out.push(max);
  }
  // Normalize to 0..1.
  let m = 0;
  for (const v of out) if (v > m) m = v;
  if (m > 0) for (let i = 0; i < out.length; i++) out[i] = out[i]! / m;
  return out;
}

/**
 * Decode an audio file and return peak data + duration. Used as a fallback
 * for voice notes that came in without precomputed peaks (e.g. user pastes
 * an existing audio file via a future drag-drop flow).
 */
export async function decodePeaks(url: string, buckets = 120): Promise<{ peaks: number[]; duration: number } | null> {
  let ctx: AudioContext | undefined;
  try {
    const res = await fetch(url, { credentials: "include" });
    if (!res.ok) return null;
    const buf = await res.arrayBuffer();
    const AudioCtx =
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext ||
      window.AudioContext;
    ctx = new AudioCtx();
    const audioBuf = await ctx.decodeAudioData(buf);
    const ch = audioBuf.getChannelData(0);
    const out: number[] = [];
    const bucketSize = ch.length / buckets;
    for (let i = 0; i < buckets; i++) {
      const a = Math.floor(i * bucketSize);
      const b = Math.floor((i + 1) * bucketSize);
      let max = 0;
      for (let j = a; j < b; j++) {
        const v = Math.abs(ch[j] ?? 0);
        if (v > max) max = v;
      }
      out.push(max);
    }
    let m = 0;
    for (const v of out) if (v > m) m = v;
    if (m > 0) for (let i = 0; i < out.length; i++) out[i] = out[i]! / m;
    const duration = audioBuf.duration;
    return { peaks: out, duration };
  } catch {
    return null;
  } finally { if (ctx && ctx.state !== "closed") await ctx.close().catch(() => undefined); }
}

export function fmtClockMs(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m.toString().padStart(1, "0")}:${r.toString().padStart(2, "0")}`;
}

/* ----------------------- live transcription -----------------------
 * flask's "Just Talk" — turn a voice note into written feedback. Claude's API
 * can't take audio, so we use the browser's Web Speech API (Chrome ships it as
 * webkitSpeechRecognition) to recognise speech *while* the note records.
 * Heads-up: in Chrome this streams audio to Google's speech service, so it is
 * gated behind an explicit toggle in the composer.
 */

export type TranscriberHandle = {
  start: () => void;
  stop: () => void;
  /** Best transcript so far (final results + current interim). */
  readonly text: string;
};

type SpeechRecognitionCtor = new () => {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  start: () => void;
  stop: () => void;
  abort: () => void;
  onresult: ((e: { resultIndex: number; results: ArrayLike<{ 0: { transcript: string }; isFinal: boolean }> }) => void) | null;
  onend: (() => void) | null;
  onerror: ((e: unknown) => void) | null;
};

function speechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { SpeechRecognition?: SpeechRecognitionCtor; webkitSpeechRecognition?: SpeechRecognitionCtor };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

/** True iff the browser exposes the Web Speech recognition API. */
export function canTranscribe(): boolean {
  return speechRecognitionCtor() !== null;
}

/** Start a recognition session that accumulates a transcript until stopped. */
export function createTranscriber(lang = "en-US"): TranscriberHandle | null {
  const SR = speechRecognitionCtor();
  if (!SR) return null;
  const rec = new SR();
  rec.continuous = true;
  rec.interimResults = true;
  rec.lang = lang;

  let finalText = "";
  let interim = "";
  let running = false;

  rec.onresult = (e) => {
    interim = "";
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const r = e.results[i]!;
      if (r.isFinal) finalText += r[0].transcript + " ";
      else interim += r[0].transcript;
    }
  };
  // Chrome ends recognition after a pause; restart while we're still recording.
  rec.onend = () => { if (running) { try { rec.start(); } catch { /* noop */ } } };
  rec.onerror = () => { /* swallow — transcription is best-effort */ };

  return {
    start: () => { running = true; try { rec.start(); } catch { /* noop */ } },
    stop: () => { running = false; try { rec.abort(); } catch { /* already stopped */ } },
    get text() { return (finalText + interim).replace(/\s+/g, " ").trim(); },
  };
}
