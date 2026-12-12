export interface WakeOptions {
  /** Tempo máximo total tentando (ms). */
  maxMs?: number;
  /** Timeout por tentativa (ms). */
  attemptTimeoutMs?: number;
  fetchImpl?: typeof fetch;
  /** Chamado quando a primeira tentativa falha (servidor provavelmente hibernando). */
  onSlow?: () => void;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * Render (plano gratuito) hiberna o servidor. Antes de abrir o WebSocket,
 * fazemos GET /health com backoff até ~60 s para acordá-lo.
 */
export async function wakeServer(baseUrl: string, opts: WakeOptions = {}): Promise<boolean> {
  const {
    maxMs = 65_000,
    attemptTimeoutMs = 10_000,
    fetchImpl = fetch,
    onSlow,
    sleep = defaultSleep,
    now = Date.now,
  } = opts;
  const start = now();
  let delay = 1000;
  let attempt = 0;
  while (now() - start < maxMs) {
    attempt++;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), attemptTimeoutMs);
    try {
      const res = await fetchImpl(`${baseUrl}/health`, { signal: ctrl.signal, cache: "no-store" });
      if (res.ok) return true;
    } catch {
      /* hibernando, rede fora ou abortado: tenta de novo */
    } finally {
      clearTimeout(timer);
    }
    if (attempt === 1) onSlow?.();
    const remaining = maxMs - (now() - start);
    if (remaining <= 0) break;
    await sleep(Math.min(delay, remaining));
    delay = Math.min(delay * 2, 8000);
  }
  return false;
}
