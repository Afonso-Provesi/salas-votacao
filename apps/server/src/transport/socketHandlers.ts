import type { Server, Socket } from "socket.io";
import type { ZodType, ZodTypeDef } from "zod";
import {
  LIMITS,
  parseEvent,
  ROOM_CODE_REGEX,
  sanitizeDisplayText,
  zodErrors,
  type Ack,
  type ClientToServerEvents,
  type DeltaOp,
  type ErrorCode,
  type EventDef,
  type ServerToClientEvents,
} from "@salas/shared";
import type { Catalog } from "../catalog.js";
import type { Config } from "../config.js";
import { log } from "../logger.js";
import { fail, type Fail, type Room } from "../domain/room.js";
import type { RoomManager } from "../domain/roomManager.js";
import { hashPassword, verifyPassword } from "../security/password.js";
import { KeyedRateLimiter, perMinute, SocketRateLimiter } from "../security/rateLimit.js";
import * as S from "./schemas.js";

export interface SocketData {
  ip: string;
  code?: string;
  playerId?: string;
  /** Fila para processar eventos do socket em série (evita corridas entre awaits). */
  chain: Promise<void>;
  limiter: SocketRateLimiter;
}

export type IoServer = Server<ClientToServerEvents, ServerToClientEvents, Record<string, never>, SocketData>;
export type IoSocket = Socket<ClientToServerEvents, ServerToClientEvents, Record<string, never>, SocketData>;

type AnyAck = Ack<Record<string, unknown>>;
type LooseSocket = { on(ev: string, fn: (...args: unknown[]) => void): void };

export interface HandlerDeps {
  io: IoServer;
  manager: RoomManager;
  catalog: Catalog;
  config: Config;
  now?: () => number;
}

export const roomKey = (code: string) => `room:${code}`;
const sessionKey = (code: string, playerId: string) => `${code}:${playerId}`;

export function clientIp(socket: IoSocket, trustProxy: boolean): string {
  if (trustProxy) {
    const xff = socket.handshake.headers["x-forwarded-for"];
    // Usa o ÚLTIMO valor: é o que o proxy do Render acrescenta; os anteriores podem ser forjados pelo cliente.
    const raw = Array.isArray(xff) ? xff.join(",") : xff;
    const parts = raw?.split(",").map((s) => s.trim()).filter(Boolean) ?? [];
    const last = parts[parts.length - 1];
    if (last) return last;
  }
  return socket.handshake.address || "unknown";
}

export function registerSocketHandlers(deps: HandlerDeps) {
  const { io, manager, catalog, config } = deps;
  const now = deps.now ?? Date.now;

  /** code:playerId -> socket.id ativo daquele jogador. */
  const sessions = new Map<string, string>();
  const connsPerIp = new Map<string, number>();
  const createLimiter = new KeyedRateLimiter(perMinute(5), now);
  const joinFailLimiter = new KeyedRateLimiter(perMinute(10), now);

  const pruneTimer = setInterval(() => {
    createLimiter.prune();
    joinFailLimiter.prune();
  }, 60_000);
  pruneTimer.unref();

  // ---------------------------------------------------------------------------
  // Helpers de associação socket <-> jogador
  // ---------------------------------------------------------------------------

  function socketById(id: string | undefined): IoSocket | undefined {
    return id ? (io.sockets.sockets.get(id) as IoSocket | undefined) : undefined;
  }

  function bind(socket: IoSocket, room: Room, playerId: string): void {
    socket.data.code = room.code;
    socket.data.playerId = playerId;
    sessions.set(sessionKey(room.code, playerId), socket.id);
    void socket.join(roomKey(room.code));
  }

  function unbind(socket: IoSocket): void {
    const { code, playerId } = socket.data;
    if (code && playerId) {
      const k = sessionKey(code, playerId);
      if (sessions.get(k) === socket.id) sessions.delete(k);
      void socket.leave(roomKey(code));
    }
    socket.data.code = undefined;
    socket.data.playerId = undefined;
  }

  function broadcast(room: Room, ops: DeltaOp[]): void {
    const batch = room.commit(ops);
    if (batch) io.to(roomKey(room.code)).emit("room:delta", batch);
  }

  function ctx(socket: IoSocket): { room: Room; playerId: string } | Fail {
    const { code, playerId } = socket.data;
    if (!code || !playerId) return fail("not_in_room");
    const room = manager.get(code);
    if (!room || !room.players.has(playerId)) {
      unbind(socket);
      return fail("not_in_room");
    }
    return { room, playerId };
  }

  /** Saída voluntária da sala atual (se houver). */
  function leaveCurrent(socket: IoSocket): void {
    const c = ctx(socket);
    if ("ok" in c) return;
    const { room, playerId } = c;
    unbind(socket);
    const r = room.removePlayer(playerId, "left");
    if (!r.ok) return;
    log.info("player_left", { room: room.code, player: playerId, reason: "left" });
    if (r.empty) manager.destroy(room.code, "empty");
    else broadcast(room, r.ops);
  }

  function resolveEvent(src: { catalog_id: string } | { custom?: unknown }): { ok: true; event: EventDef } | Fail {
    if ("catalog_id" in src) {
      const ev = catalog.get(src.catalog_id);
      return ev ? { ok: true, event: ev } : fail("catalog_not_found");
    }
    let size = 0;
    try {
      size = Buffer.byteLength(JSON.stringify(src.custom) ?? "", "utf8");
    } catch {
      return fail("event_invalid", "JSON inválido");
    }
    if (size > LIMITS.EVENT_JSON_MAX_BYTES) return fail("event_invalid", "evento grande demais");
    const r = parseEvent(src.custom);
    if (!r.ok) return fail("event_invalid", "evento inválido", r.errors);
    return { ok: true, event: { ...r.value, official: false } };
  }

  function validName(raw: string): boolean {
    const n = sanitizeDisplayText(raw);
    return n.length >= LIMITS.PLAYER_NAME_MIN_LEN && n.length <= LIMITS.PLAYER_NAME_MAX_LEN;
  }

  // ---------------------------------------------------------------------------
  // Hooks do RoomManager (varredura de timers)
  // ---------------------------------------------------------------------------

  manager.hooks = {
    onBatch: (room, batch) => io.to(roomKey(room.code)).emit("room:delta", batch),
    onPlayersRemoved: (room, removed) => {
      for (const { playerId, reason } of removed) {
        const k = sessionKey(room.code, playerId);
        const s = socketById(sessions.get(k));
        if (s) unbind(s);
        sessions.delete(k);
        log.info("player_left", { room: room.code, player: playerId, reason });
      }
    },
    onRoomDestroyed: (room, reason) => {
      io.to(roomKey(room.code)).emit("room:closed", { reason });
      for (const pid of room.players.keys()) {
        const k = sessionKey(room.code, pid);
        const s = socketById(sessions.get(k));
        if (s) unbind(s);
        sessions.delete(k);
      }
      io.in(roomKey(room.code)).socketsLeave(roomKey(room.code));
      log.info("room_destroyed", { room: room.code, reason });
    },
  };

  // ---------------------------------------------------------------------------
  // Registro de handlers
  // ---------------------------------------------------------------------------

  function on<T>(
    socket: IoSocket,
    event: keyof ClientToServerEvents,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    schema: ZodType<T, ZodTypeDef, any>,
    fn: (payload: T) => Promise<AnyAck> | AnyAck,
  ): void {
    (socket as unknown as LooseSocket).on(event, (rawPayload: unknown, rawAck: unknown) => {
      let payload = rawPayload;
      let ack = rawAck;
      if (typeof payload === "function" && ack === undefined) {
        ack = payload;
        payload = undefined;
      }
      let replied = false;
      const reply = (r: AnyAck) => {
        if (replied) return;
        replied = true;
        if (typeof ack !== "function") return;
        try {
          (ack as (r: AnyAck) => void)(r);
        } catch (err) {
          log.warn("ack_failed", { event, err });
        }
      };
      const run = async () => {
        try {
          const parsed = schema.safeParse(payload);
          if (!parsed.success) {
            reply({ ok: false, error: "bad_request", details: zodErrors(parsed.error) });
            return;
          }
          reply(await fn(parsed.data));
        } catch (err) {
          log.error("handler_error", { event, room: socket.data.code, err });
          reply({ ok: false, error: "internal" });
        }
      };
      socket.data.chain = socket.data.chain.then(run, run);
    });
  }

  const ok = (extra: Record<string, unknown> = {}): AnyAck => ({ ok: true, ...extra }) as AnyAck;
  const err = (f: Fail): AnyAck => f;
  const failCode = (error: ErrorCode, message?: string): AnyAck => fail(error, message);

  function hostAction<T>(
    socket: IoSocket,
    event: keyof ClientToServerEvents,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    schema: ZodType<T, ZodTypeDef, any>,
    fn: (room: Room, playerId: string, p: T) => { ok: true; ops: DeltaOp[] } | Fail,
  ): void {
    on(socket, event, schema, (p) => {
      const c = ctx(socket);
      if ("ok" in c) return err(c);
      const r = fn(c.room, c.playerId, p);
      if (!r.ok) return err(r);
      broadcast(c.room, r.ops);
      return ok();
    });
  }

  // Conexões por IP + checagem de origem já feita em allowRequest.
  io.use((socket, next) => {
    const ip = clientIp(socket as IoSocket, config.trustProxy);
    const n = connsPerIp.get(ip) ?? 0;
    if (n >= config.maxConnPerIp) {
      log.warn("conn_limit", { ip });
      next(new Error("too_many_connections"));
      return;
    }
    connsPerIp.set(ip, n + 1);
    socket.data.ip = ip;
    socket.data.chain = Promise.resolve();
    socket.data.limiter = new SocketRateLimiter(now);
    next();
  });

  io.on("connection", (socket: IoSocket) => {
    // Rate limit por socket em todos os eventos.
    socket.use((packet, next) => {
      const verdict = socket.data.limiter.check();
      if (verdict === "ok") return next();
      const ack = packet[packet.length - 1];
      if (typeof ack === "function") {
        try {
          (ack as (r: AnyAck) => void)(failCode("rate_limited"));
        } catch {
          /* ignora */
        }
      }
      if (verdict === "abuse") {
        log.warn("socket_abuse_disconnect", { ip: socket.data.ip });
        socket.disconnect(true);
      }
    });

    socket.on("disconnect", () => {
      const ip = socket.data.ip;
      const n = (connsPerIp.get(ip) ?? 1) - 1;
      if (n <= 0) connsPerIp.delete(ip);
      else connsPerIp.set(ip, n);

      const { code, playerId } = socket.data;
      if (!code || !playerId) return;
      const k = sessionKey(code, playerId);
      if (sessions.get(k) !== socket.id) return; // já substituído por outra aba
      sessions.delete(k);
      const room = manager.get(code);
      if (!room) return;
      const r = room.disconnect(playerId, now());
      if (r.ok) broadcast(room, r.ops);
      log.info("player_disconnected", { room: code, player: playerId });
    });

    // ---- room:create --------------------------------------------------------
    on(socket, "room:create", S.createRoomSchema, async (p) => {
      if (!createLimiter.take(socket.data.ip)) return failCode("rate_limited");
      if (!validName(p.name)) return failCode("bad_request", "nome inválido");
      const ev = resolveEvent(p.event);
      if (!ev.ok) return err(ev);
      const passwordHash = p.password ? await hashPassword(p.password) : null;
      leaveCurrent(socket);
      const r = manager.create({ hostName: p.name, event: ev.event, passwordHash, maxPlayers: p.max_players });
      if (!r.ok) return err(r);
      bind(socket, r.room, r.player.id);
      log.info("room_created", {
        room: r.room.code,
        event: ev.event.id,
        official: ev.event.official,
        has_password: r.room.hasPassword,
        rooms: manager.size,
      });
      return ok({ session_token: r.player.sessionToken, snapshot: r.room.snapshotFor(r.player.id) });
    });

    // ---- room:join ----------------------------------------------------------
    on(socket, "room:join", S.joinRoomSchema, async (p) => {
      const ip = socket.data.ip;
      if (!joinFailLimiter.peek(ip)) return failCode("rate_limited");
      const failed = (code: ErrorCode) => {
        joinFailLimiter.take(ip);
        return failCode(code);
      };
      const code = p.code.trim().toUpperCase();
      if (!ROOM_CODE_REGEX.test(code)) return failed("room_not_found");
      let room = manager.get(code);
      if (!room) return failed("room_not_found");

      // Reconexão com session_token válido (nome enviado é ignorado).
      const existing = p.session_token ? room.playerByToken(p.session_token) : undefined;
      if (existing) {
        if (socket.data.code === code && socket.data.playerId === existing.id) {
          return ok({ session_token: existing.sessionToken, snapshot: room.snapshotFor(existing.id) });
        }
        leaveCurrent(socket);
        room = manager.get(code);
        if (!room || !room.players.has(existing.id)) return failCode("session_invalid");
        // Último vence: derruba a aba antiga.
        const old = socketById(sessions.get(sessionKey(code, existing.id)));
        if (old && old.id !== socket.id) {
          unbind(old);
          old.emit("room:closed", { reason: "replaced" });
          old.disconnect(true);
        }
        const r = room.reconnect(existing.id);
        if (!r.ok) return err(r);
        broadcast(room, r.ops);
        bind(socket, room, existing.id);
        log.info("player_reconnected", { room: code, player: existing.id });
        return ok({ session_token: existing.sessionToken, snapshot: room.snapshotFor(existing.id) });
      }

      if (room.isBanned(p.session_token)) return failed("banned");
      if (!validName(p.name)) return failCode("bad_request", "nome inválido");
      if (room.hasPassword) {
        const good = await verifyPassword(p.password ?? "", room.passwordHash!);
        if (!good) return failed("wrong_password");
        room = manager.get(code);
        if (!room) return failCode("room_not_found");
      }
      if (room.isFull()) return failCode("room_full");
      leaveCurrent(socket);
      room = manager.get(code);
      if (!room) return failCode("room_not_found");
      const r = room.addPlayer(p.name, now());
      if (!r.ok) return err(r);
      broadcast(room, r.ops);
      bind(socket, room, r.player.id);
      log.info("player_joined", { room: code, player: r.player.id, players: room.players.size });
      return ok({ session_token: r.player.sessionToken, snapshot: room.snapshotFor(r.player.id) });
    });

    // ---- room:resync / room:leave ------------------------------------------
    on(socket, "room:resync", S.emptySchema, () => {
      const c = ctx(socket);
      if ("ok" in c) return err(c);
      return ok({ snapshot: c.room.snapshotFor(c.playerId) });
    });

    on(socket, "room:leave", S.emptySchema, () => {
      leaveCurrent(socket);
      return ok();
    });

    // ---- votos --------------------------------------------------------------
    on(socket, "vote:cast", S.castVoteSchema, (p) => {
      const c = ctx(socket);
      if ("ok" in c) return err(c);
      const r = c.room.castVote(c.playerId, p.category_id, p.nominee_id);
      if (!r.ok) return err(r);
      broadcast(c.room, r.ops);
      return ok({ votes: r.votes });
    });

    on(socket, "vote:import", S.importVotesSchema, (p) => {
      const c = ctx(socket);
      if ("ok" in c) return err(c);
      const r = c.room.importVotes(c.playerId, p.votes);
      if (!r.ok) return err(r);
      broadcast(c.room, r.ops);
      return ok({ applied: r.applied, rejected: r.rejected, votes: r.votes });
    });

    // ---- host ---------------------------------------------------------------
    hostAction(socket, "host:set_event", S.setEventSchema, (room, pid, p) => {
      if (room.hostId !== pid) return fail("not_host");
      const ev = resolveEvent(p.event);
      if (!ev.ok) return ev;
      return room.setEvent(pid, ev.event);
    });
    hostAction(socket, "host:focus", S.categorySchema, (room, pid, p) => room.focus(pid, p.category_id));
    hostAction(socket, "host:reveal", S.categorySchema, (room, pid, p) => room.reveal(pid, p.category_id));
    hostAction(socket, "host:winner", S.winnerSchema, (room, pid, p) =>
      room.winner(pid, p.category_id, p.nominee_id),
    );
    hostAction(socket, "host:lobby", S.emptySchema, (room, pid) => room.toLobby(pid));
    hostAction(socket, "host:finish", S.emptySchema, (room, pid) => room.finish(pid));
    hostAction(socket, "host:transfer", S.playerTargetSchema, (room, pid, p) => room.transferHost(pid, p.player_id));

    on(socket, "host:kick", S.playerTargetSchema, (p) => {
      const c = ctx(socket);
      if ("ok" in c) return err(c);
      const r = c.room.kick(c.playerId, p.player_id);
      if (!r.ok) return err(r);
      const target = socketById(sessions.get(sessionKey(c.room.code, p.player_id)));
      if (target) {
        target.emit("room:kicked", { reason: "kicked_by_host" });
        unbind(target);
      }
      sessions.delete(sessionKey(c.room.code, p.player_id));
      broadcast(c.room, r.ops);
      target?.disconnect(true);
      log.info("player_left", { room: c.room.code, player: p.player_id, reason: "kicked" });
      return ok();
    });
  });

  return {
    sessions,
    stop: () => clearInterval(pruneTimer),
  };
}
