import { useCallback, useEffect, useRef } from "react";

/** One ordering rule for initial reads, reconnects and mutation acknowledgements.
 * Events invalidate in-flight reads; newer reads cancel older ones. Mutations
 * reload authoritative state instead of replaying an acknowledgement that may
 * already have been superseded by another client.
 */
export function useLiveSnapshot<T>(load: (signal: AbortSignal) => Promise<T>, apply: (snapshot: T) => void, onError: (message: string) => void) {
  const revision = useRef(0);
  const pending = useRef<AbortController | null>(null);
  const invalidate = useCallback(() => { revision.current++; }, []);
  const refresh = useCallback(async () => {
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    try {
      while (!controller.signal.aborted) {
        const version = revision.current;
        const snapshot = await load(controller.signal);
        if (controller.signal.aborted) return;
        if (version !== revision.current) continue;
        apply(snapshot); return;
      }
    } catch (error) {
      if (!controller.signal.aborted) onError(error instanceof Error ? error.message : "Couldn't refresh the workspace");
    } finally { if (pending.current === controller) pending.current = null; }
  }, [load, apply, onError]);
  const reconcile = useCallback(() => { invalidate(); void refresh(); }, [invalidate, refresh]);
  useEffect(() => () => { pending.current?.abort(); }, [refresh]);
  return { refresh, invalidate, reconcile };
}
