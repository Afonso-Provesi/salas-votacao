/** Token bucket com relógio injetável. */
export class TokenBucket {
  private tokens: number;
  private last: number;

  constructor(
    readonly capacity: number,
    /** tokens por milissegundo */
    readonly refillPerMs: number,
    now: number,
  ) {
    this.tokens = capacity;
    this.last = now;
  }

  private refill(now: number): void {
    const elapsed = Math.max(0, now - this.last);
    this.tokens = Math.min(this.capacity, this.tokens + elapsed * this.refillPerMs);
    this.last = now;
  }

  /** Consome `n` tokens se houver; retorna false se estourou. */
  take(now: number, n = 1): boolean {
    this.refill(now);
    if (this.tokens < n) return false;
    this.tokens -= n;
    return true;
  }

  /** Há pelo menos `n` tokens (sem consumir)? */
  peek(now: number, n = 1): boolean {
    this.refill(now);
    return this.tokens >= n;
  }

  isFull(now: number): boolean {
    this.refill(now);
    return this.tokens >= this.capacity;
  }
}

export interface RateSpec {
  capacity: number;
  perMs: number; // janela em que `capacity` tokens são repostos
}

export const perSecond = (rate: number, burst: number): RateSpec => ({ capacity: burst, perMs: (1000 * burst) / rate });
export const perMinute = (n: number): RateSpec => ({ capacity: n, perMs: 60_000 });

/** Conjunto de buckets por chave (ex.: IP), com limpeza de chaves ociosas. */
export class KeyedRateLimiter {
  private readonly buckets = new Map<string, TokenBucket>();

  constructor(
    private readonly spec: RateSpec,
    private readonly now: () => number = Date.now,
    private readonly maxKeys = 50_000,
  ) {}

  private bucket(key: string): TokenBucket {
    let b = this.buckets.get(key);
    if (!b) {
      if (this.buckets.size >= this.maxKeys) this.prune();
      b = new TokenBucket(this.spec.capacity, this.spec.capacity / this.spec.perMs, this.now());
      this.buckets.set(key, b);
    }
    return b;
  }

  take(key: string, n = 1): boolean {
    return this.bucket(key).take(this.now(), n);
  }

  peek(key: string, n = 1): boolean {
    return this.bucket(key).peek(this.now(), n);
  }

  /** Remove buckets cheios (equivalentes a "nunca usados"). */
  prune(): void {
    const t = this.now();
    for (const [k, b] of this.buckets) if (b.isFull(t)) this.buckets.delete(k);
  }

  get keys(): number {
    return this.buckets.size;
  }
}

/**
 * Limite por socket (eventos/s) com detecção de abuso: se o socket continua
 * estourando o limite (muitas rejeições numa janela), deve ser desconectado.
 */
export class SocketRateLimiter {
  private readonly bucket: TokenBucket;
  private violations = 0;
  private windowStart: number;

  constructor(
    private readonly now: () => number = Date.now,
    spec: RateSpec = perSecond(15, 30),
    private readonly abuseThreshold = 60,
    private readonly abuseWindowMs = 10_000,
  ) {
    this.bucket = new TokenBucket(spec.capacity, spec.capacity / spec.perMs, now());
    this.windowStart = now();
  }

  /** "ok" | "limited" | "abuse" (abuse => desconectar). */
  check(): "ok" | "limited" | "abuse" {
    const t = this.now();
    if (this.bucket.take(t)) return "ok";
    if (t - this.windowStart > this.abuseWindowMs) {
      this.windowStart = t;
      this.violations = 0;
    }
    this.violations++;
    return this.violations >= this.abuseThreshold ? "abuse" : "limited";
  }
}
