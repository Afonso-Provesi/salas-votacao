/** Persistência tolerante a falhas (modo privado, cota cheia, storage desativado). */
export interface KV {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface SavedSession {
  code: string;
  session_token: string;
  name: string;
  saved_at: number;
}

const SESSIONS_KEY = "salas:sessions";
const LAST_NAME_KEY = "salas:last-name";
const MAX_SESSIONS = 10;

export function browserKV(): KV | null {
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null;
  }
}

export class SessionStorage {
  constructor(private readonly kv: KV | null) {}

  private readAll(): Record<string, SavedSession> {
    try {
      const raw = this.kv?.getItem(SESSIONS_KEY);
      if (!raw) return {};
      const parsed: unknown = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object") return {};
      const out: Record<string, SavedSession> = {};
      for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
        const s = v as Partial<SavedSession>;
        if (typeof s?.code === "string" && typeof s.session_token === "string" && typeof s.name === "string") {
          out[k] = { code: s.code, session_token: s.session_token, name: s.name, saved_at: Number(s.saved_at) || 0 };
        }
      }
      return out;
    } catch {
      return {};
    }
  }

  private writeAll(all: Record<string, SavedSession>): void {
    try {
      const entries = Object.values(all).sort((a, b) => b.saved_at - a.saved_at).slice(0, MAX_SESSIONS);
      this.kv?.setItem(SESSIONS_KEY, JSON.stringify(Object.fromEntries(entries.map((e) => [e.code, e]))));
    } catch {
      /* ignora */
    }
  }

  get(code: string): SavedSession | null {
    return this.readAll()[code] ?? null;
  }

  save(s: Omit<SavedSession, "saved_at">): void {
    const all = this.readAll();
    all[s.code] = { ...s, saved_at: Date.now() };
    this.writeAll(all);
    this.setLastName(s.name);
  }

  remove(code: string): void {
    const all = this.readAll();
    if (!(code in all)) return;
    delete all[code];
    this.writeAll(all);
  }

  /** Sessão mais recente (para retomar após F5 sem ?sala=). */
  latest(): SavedSession | null {
    return Object.values(this.readAll()).sort((a, b) => b.saved_at - a.saved_at)[0] ?? null;
  }

  lastName(): string {
    try {
      return this.kv?.getItem(LAST_NAME_KEY) ?? "";
    } catch {
      return "";
    }
  }

  setLastName(name: string): void {
    try {
      this.kv?.setItem(LAST_NAME_KEY, name);
    } catch {
      /* ignora */
    }
  }
}
