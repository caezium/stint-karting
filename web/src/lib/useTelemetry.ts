import { useEffect, useState } from "react";
import { api } from "./api";
import { parseTelemetryClient, type ParsedTelemetry } from "./telemetry";
import type { Clip } from "./types";

/**
 * Fetch + parse a clip's telemetry CSV once, for everyone who needs it.
 *
 * The charts, the track map, and the distance axis all want the same
 * Float32Arrays at full sample rate. Parsing a 55k-row CSV three times over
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
  const parseable = clip?.data && clip.data.format !== "aim_xrk_unconverted";

  useEffect(() => {
    if (!clipId || !dataFile || !parseable) {
      setParsed(null);
      setError(null);
      return;
    }
    let cancel = false;
    setLoading(true);
    setError(null);
    fetch(api.clipDataUrl(clipId), { credentials: "include" })
      .then((r) => {
        if (!r.ok) throw new Error(`${r.status}`);
        return r.text();
      })
      .then((text) => {
        if (cancel) return;
        setParsed(parseTelemetryClient(text));
      })
      .catch(() => {
        if (!cancel) {
          setParsed(null);
          setError("Couldn't load telemetry CSV");
        }
      })
      .finally(() => {
        if (!cancel) setLoading(false);
      });
    return () => { cancel = true; };
  }, [clipId, dataFile, parseable]);

  return { parsed, loading, error };
}
