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

  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      echoCancellation: true,
      noiseSuppression: true,
      // Don't autoGainControl — voice coaching notes benefit from preserving
      // the user's actual delivery level.
      autoGainControl: false,
    },
  });

  const mime = pickRecorderMime();
  const recorder = new MediaRecorder(
    stream,
    mime ? { mimeType: mime, audioBitsPerSecond: 128_000 } : undefined,
  );
  const chunks: Blob[] = [];
  recorder.addEventListener("dataavailable", (e) => {
    if (e.data && e.data.size > 0) chunks.push(e.data);
  });

  // Audio graph for the live waveform meter.
  const AudioCtx =
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext ||
    window.AudioContext;
  const ctx = new AudioCtx();
  if (ctx.state === "suspended") await ctx.resume(); // iOS Safari needs this
  const source = ctx.createMediaStreamSource(stream);
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 1024;
  analyser.smoothingTimeConstant = 0.4;
  source.connect(analyser);
  const buffer = new Uint8Array(analyser.fftSize);

  let startedAt = 0;
  let stoppedAt = 0;
  let raf = 0;
  let lastPeak = 0;
  // Rolling peaks: every ~25ms we drop the max abs deviation from 128 into a
  // bucket; the recording UI uses this to draw an oscillogram-style bar chart.
  const rollingPeaks: number[] = [];
  let lastTick = 0;

  function tick(now: number) {
    analyser.getByteTimeDomainData(buffer);
    let peak = 0;
    for (let i = 0; i < buffer.length; i++) {
      const v = Math.abs(buffer[i]! - 128) / 128;
      if (v > peak) peak = v;
    }
    lastPeak = peak;
    if (lastTick === 0) lastTick = now;
    if (now - lastTick > 25) {
      rollingPeaks.push(peak);
      // Cap the rolling buffer at 30 seconds @ 25ms = 1200 entries; older
      // entries roll out the front so the live waveform stays bounded.
      if (rollingPeaks.length > 1200) rollingPeaks.shift();
      lastTick = now;
    }
    if (recorder.state === "recording") raf = requestAnimationFrame(tick);
  }

  const handle: RecordingHandle = {
    sample: buffer,
    get elapsedMs() {
      if (!startedAt) return 0;
      return (stoppedAt || performance.now()) - startedAt;
    },
    start: async () => {
      startedAt = performance.now();
      recorder.start(100); // chunked every 100ms so dataavailable fires
      raf = requestAnimationFrame(tick);
    },
    stop: () =>
      new Promise((resolve) => {
        recorder.addEventListener(
          "stop",
          () => {
            stoppedAt = performance.now();
            cancelAnimationFrame(raf);
            // Tear down the mic stream + audio graph.
            stream.getTracks().forEach((t) => t.stop());
            void ctx.close();
            const finalMime = recorder.mimeType || mime || "audio/webm";
            const blob = new Blob(chunks, { type: finalMime });
            // Resample rolling peaks down to ~120 buckets for storage.
            const peaks = resamplePeaks(rollingPeaks, 120);
            resolve({
              blob,
              mime: finalMime,
              durationMs: stoppedAt - startedAt,
              peaks,
            });
          },
          { once: true },
        );
        recorder.stop();
      }),
    cancel: () => {
      cancelAnimationFrame(raf);
      try { recorder.stop(); } catch { /* noop */ }
      stream.getTracks().forEach((t) => t.stop());
      void ctx.close();
    },
  };

  // expose lastPeak via a getter-friendly hack so callers can read live volume
  Object.defineProperty(handle, "lastPeak", { get: () => lastPeak });

  return handle;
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
  try {
    const res = await fetch(url, { credentials: "include" });
    const buf = await res.arrayBuffer();
    const AudioCtx =
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext ||
      window.AudioContext;
    const ctx = new AudioCtx();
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
    void ctx.close();
    return { peaks: out, duration };
  } catch {
    return null;
  }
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
    stop: () => { running = false; try { rec.stop(); } catch { /* noop */ } },
    get text() { return (finalText + interim).replace(/\s+/g, " ").trim(); },
  };
}
