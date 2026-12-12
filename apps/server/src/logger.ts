/** Logger JSON de uma linha. Nunca passe senhas ou session tokens aqui. */
export type LogLevel = "debug" | "info" | "warn" | "error";
const ORDER: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };

let minLevel: LogLevel = "info";
let silent = false;

export function configureLogger(opts: { level?: LogLevel; silent?: boolean }): void {
  if (opts.level) minLevel = opts.level;
  if (opts.silent !== undefined) silent = opts.silent;
}

const REDACT = /pass|token|secret|hash/i;

function write(level: LogLevel, msg: string, fields?: Record<string, unknown>): void {
  if (silent || ORDER[level] < ORDER[minLevel]) return;
  const entry: Record<string, unknown> = { ts: new Date().toISOString(), level, msg };
  if (fields) {
    for (const [k, v] of Object.entries(fields)) {
      if (REDACT.test(k)) continue; // defesa extra: nunca loga campos sensíveis
      entry[k] = v instanceof Error ? { name: v.name, message: v.message } : v;
    }
  }
  const line = JSON.stringify(entry);
  if (level === "error" || level === "warn") process.stderr.write(line + "\n");
  else process.stdout.write(line + "\n");
}

export const log = {
  debug: (msg: string, f?: Record<string, unknown>) => write("debug", msg, f),
  info: (msg: string, f?: Record<string, unknown>) => write("info", msg, f),
  warn: (msg: string, f?: Record<string, unknown>) => write("warn", msg, f),
  error: (msg: string, f?: Record<string, unknown>) => write("error", msg, f),
};
