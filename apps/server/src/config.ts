import { LIMITS, TIMINGS } from "@salas/shared";

export interface Config {
  port: number;
  nodeEnv: string;
  clientOrigins: string[];
  trustProxy: boolean;
  catalogDir: string | undefined;
  playerGraceMs: number;
  hostGraceMs: number;
  roomIdleTtlMs: number;
  maxRooms: number;
  sweepIntervalMs: number;
  maxConnPerIp: number;
  logLevel: "debug" | "info" | "warn" | "error";
  /** Serve o build do cliente (apps/client/dist) no mesmo servidor. */
  serveClient: boolean;
  staticDir: string | undefined;
}

type Env = Record<string, string | undefined>;

function int(env: Env, key: string, def: number, min = 0, max = Number.MAX_SAFE_INTEGER): number {
  const raw = env[key];
  if (raw === undefined || raw.trim() === "") return def;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new Error(`Variável de ambiente inválida: ${key}=${raw}`);
  }
  return n;
}

function bool(env: Env, key: string, def: boolean): boolean {
  const raw = env[key]?.trim().toLowerCase();
  if (!raw) return def;
  return raw === "1" || raw === "true" || raw === "yes";
}

export const DEV_ORIGIN = "http://localhost:5173";

export function loadConfig(env: Env = process.env): Config {
  const nodeEnv = env.NODE_ENV ?? "development";
  const origins = (env.CLIENT_ORIGIN ?? "")
    .split(",")
    .map((s) => s.trim().replace(/\/+$/, ""))
    .filter(Boolean);
  if (origins.length === 0 && nodeEnv !== "production") origins.push(DEV_ORIGIN);
  const level = (env.LOG_LEVEL ?? "info").toLowerCase();
  return {
    port: int(env, "PORT", 3001, 0, 65535),
    nodeEnv,
    clientOrigins: origins,
    trustProxy: bool(env, "TRUST_PROXY", false),
    catalogDir: env.CATALOG_DIR?.trim() || undefined,
    playerGraceMs: int(env, "PLAYER_GRACE_MS", TIMINGS.PLAYER_GRACE_MS, 1000),
    hostGraceMs: int(env, "HOST_GRACE_MS", TIMINGS.HOST_GRACE_MS, 1000),
    roomIdleTtlMs: int(env, "ROOM_IDLE_TTL_MS", TIMINGS.ROOM_IDLE_TTL_MS, 1000),
    maxRooms: int(env, "MAX_ROOMS", LIMITS.ROOMS_MAX, 1),
    sweepIntervalMs: int(env, "SWEEP_INTERVAL_MS", 5000, 100),
    maxConnPerIp: int(env, "MAX_CONN_PER_IP", 30, 1),
    serveClient: bool(env, "SERVE_CLIENT", true),
    staticDir: env.STATIC_DIR?.trim() || undefined,
    logLevel: (["debug", "info", "warn", "error"].includes(level) ? level : "info") as Config["logLevel"],
  };
}
