import { useEffect, useState } from "react";
import { api } from "./api";
import { parseTelemetryCsv, type ParsedTelemetry } from "@stint/shared/telemetry";
import type { Clip } from "./types";

/**
 * Fetch + parse a clip's telemetry CSV once, for everyone who needs it.
 *
 * The charts, the track map, and the distance axis all want the same
 * Float64Arrays at full sample rate. Parsing a 55k-row CSV three times over
 * would be silly, so the clip page owns one parse and passes it down.
 */
export function useTelemetry(clip: Clip | null): {
  parsed: ParsedTelemetry | null;
  loading: boolean;
  error: string | null;
} {
  const [parsed, setParsed] = useState<ParsedTelemetry | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const clipId = clip?.id ?? null;
  const dataFile = clip?.data?.filename ?? null;
  // An unconverted .xrk has no CSV to read — don't bother fetching.
  const parseable = !!clip?.data && clip.data.format !== "aim_xrk_unconverted";

  useEffect(() => {
    if (!clipId || !dataFile || !parseable) {
      setParsed(null);
      setLoading(false);
      setError(null);
      return;
    }
    const controller = new AbortController();
    setParsed(null);
    setLoading(true);
    setError(null);
    fetch(api.clipDataUrl(clipId), { credentials: "include", signal: controller.signal })
      .then((r) => {
        if (!r.ok) throw new Error(`${r.status}`);
        return r.text();
      })
      .then((text) => {
        if (controller.signal.aborted) return;
        setParsed(parseTelemetryCsv(text));
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          setParsed(null);
          setError(error instanceof Error ? error.message : "Couldn't load telemetry CSV");
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [clipId, dataFile, parseable]);

  return { parsed, loading, error };
}
