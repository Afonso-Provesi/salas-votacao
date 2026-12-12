import { createServer, type IncomingMessage, type Server as HttpServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { Server } from "socket.io";
import { LIMITS, type HealthResponse } from "@salas/shared";
import type { Catalog } from "./catalog.js";
import type { Config } from "./config.js";
import { RoomManager } from "./domain/roomManager.js";
import { log } from "./logger.js";
import { registerSocketHandlers, roomKey, type IoServer } from "./transport/socketHandlers.js";
import { createStaticHandler, resolveStaticDir } from "./static.js";

export interface AppOptions {
  config: Config;
  catalog: Catalog;
  now?: () => number;
  /** Desliga o setInterval da varredura (testes chamam manager.sweep manualmente). */
  autoSweep?: boolean;
}

export interface App {
  http: HttpServer;
  io: IoServer;
  manager: RoomManager;
  listen(port?: number, host?: string): Promise<number>;
  close(reason?: string): Promise<void>;
}

const CATALOG_CACHE = "public, max-age=300, stale-while-revalidate=600";

export function createApp(opts: AppOptions): App {
  const { config, catalog } = opts;
  const now = opts.now ?? Date.now;
  const startedAt = now();
  const allowed = new Set(config.clientOrigins);
  const staticDir = config.serveClient ? resolveStaticDir(config.staticDir) : undefined;
  const serveStatic = staticDir ? createStaticHandler(staticDir) : undefined;
  if (config.serveClient) log.info(staticDir ? "static_enabled" : "static_missing", { dir: staticDir ?? config.staticDir });

  /** Mesma origem: o site é servido por este próprio servidor. */
  function sameOrigin(origin: string, host: string | undefined): boolean {
    try {
      return !!host && new URL(origin).host === host;
    } catch {
      return false;
    }
  }

  const manager = new RoomManager({
    maxRooms: config.maxRooms,
    playerGraceMs: config.playerGraceMs,
    hostGraceMs: config.hostGraceMs,
    roomIdleTtlMs: config.roomIdleTtlMs,
    now,
  });

  function send(req: IncomingMessage, res: ServerResponse, status: number, body: unknown, cache?: string): void {
    const json = JSON.stringify(body);
    res.statusCode = status;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Cache-Control", cache ?? "no-store");
    res.setHeader("Content-Length", Buffer.byteLength(json));
    res.end(req.method === "HEAD" ? undefined : json);
  }

  function handle(req: IncomingMessage, res: ServerResponse): void {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("X-Frame-Options", "DENY");
    const origin = req.headers.origin;
    if (origin && allowed.has(origin)) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS");
      res.setHeader("Access-Control-Allow-Headers", "Content-Type");
      res.setHeader("Access-Control-Max-Age", "600");
    }
    res.setHeader("Vary", "Origin");

    if (req.method === "OPTIONS") {
      res.statusCode = 204;
      res.end();
      return;
    }
    if (req.method !== "GET" && req.method !== "HEAD") {
      res.setHeader("Allow", "GET, HEAD, OPTIONS");
      send(req, res, 405, { error: "method_not_allowed" });
      return;
    }
    let path: string;
    try {
      path = new URL(req.url ?? "/", "http://localhost").pathname;
    } catch {
      send(req, res, 400, { error: "bad_request" });
      return;
    }
    if (path === "/health" || (path === "/" && !serveStatic)) {
      const body: HealthResponse = { ok: true, uptime_s: Math.floor((now() - startedAt) / 1000), rooms: manager.size };
      send(req, res, 200, body);
      return;
    }
    if (path === "/api/catalog" || path === "/api/catalog/") {
      send(req, res, 200, catalog.list(), CATALOG_CACHE);
      return;
    }
    const m = /^\/api\/catalog\/([^/]{1,64})\/?$/.exec(path);
    if (m) {
      let id: string;
      try {
        id = decodeURIComponent(m[1]!);
      } catch {
        send(req, res, 400, { error: "bad_request" });
        return;
      }
      const ev = catalog.get(id);
      if (!ev) send(req, res, 404, { error: "catalog_not_found" });
      else send(req, res, 200, ev, CATALOG_CACHE);
      return;
    }
    if (serveStatic && !path.startsWith("/api/") && !path.startsWith("/socket.io") && serveStatic(req, res, path)) return;
    send(req, res, 404, { error: "not_found" });
  }

  const http = createServer((req, res) => {
    try {
      handle(req, res);
    } catch (err) {
      log.error("http_error", { err, path: req.url });
      if (!res.headersSent) send(req, res, 500, { error: "internal" });
      else res.end();
    }
  });
  http.headersTimeout = 20_000;
  http.requestTimeout = 30_000;

  const io: IoServer = new Server(http, {
    cors: { origin: [...allowed], methods: ["GET", "POST"], credentials: false },
    maxHttpBufferSize: LIMITS.SOCKET_MAX_PAYLOAD_BYTES,
    pingInterval: 20_000,
    pingTimeout: 20_000,
    connectTimeout: 20_000,
    serveClient: false,
    // WebSocket não é coberto por CORS: rejeita handshakes de origens de navegador não permitidas.
    allowRequest: (req, cb) => {
      const o = req.headers.origin;
      if (!o || allowed.has(o) || sameOrigin(o, req.headers.host)) cb(null, true);
      else {
        log.warn("origin_rejected", { origin: o });
        cb("origin not allowed", false);
      }
    },
  });

  const handlers = registerSocketHandlers({ io, manager, catalog, config, now });

  let sweepTimer: NodeJS.Timeout | undefined;
  if (opts.autoSweep !== false) {
    sweepTimer = setInterval(() => {
      try {
        manager.sweep();
      } catch (err) {
        log.error("sweep_error", { err });
      }
    }, config.sweepIntervalMs);
    sweepTimer.unref();
  }

  let closing: Promise<void> | null = null;

  return {
    http,
    io,
    manager,
    listen(port = config.port, host?: string) {
      return new Promise((resolve, reject) => {
        http.once("error", reject);
        http.listen(port, host, () => {
          http.off("error", reject);
          resolve((http.address() as AddressInfo).port);
        });
      });
    },
    close(reason = "server_restart") {
      if (closing) return closing;
      closing = (async () => {
        if (sweepTimer) clearInterval(sweepTimer);
        handlers.stop();
        for (const code of manager.rooms.keys()) io.to(roomKey(code)).emit("room:closed", { reason });
        // Dá tempo de os pacotes saírem antes de fechar as conexões.
        await new Promise((r) => setTimeout(r, 50));
        manager.rooms.clear();
        await new Promise<void>((resolve) => {
          io.close(() => resolve());
        });
        http.closeAllConnections?.();
      })();
      return closing;
    },
  };
}
