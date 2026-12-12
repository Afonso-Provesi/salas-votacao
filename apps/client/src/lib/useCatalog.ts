import { useCallback, useEffect, useState } from "react";
import type { EventSummary } from "@salas/shared";
import { fetchCatalog } from "./api";
import { roomStore } from "../realtime/store";

export function useCatalog(enabled = true) {
  const [catalog, setCatalog] = useState<EventSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    if (!enabled) return;
    const ctrl = new AbortController();
    setLoading(true);
    setError(null);
    (async () => {
      // acorda o servidor (Render hiberna) e já deixa o socket pronto
      const awake = await roomStore.ensureConnected();
      if (ctrl.signal.aborted) return;
      if (!awake) throw new Error("offline");
      setCatalog(await fetchCatalog(ctrl.signal));
    })()
      .catch(() => {
        if (!ctrl.signal.aborted) setError("Não foi possível carregar o catálogo.");
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setLoading(false);
      });
    return () => ctrl.abort();
  }, [enabled, nonce]);

  const retry = useCallback(() => setNonce((n) => n + 1), []);
  return { catalog, loading, error, retry };
}
