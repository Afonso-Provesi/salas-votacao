import { randomBytes, randomInt } from "node:crypto";
import {
  LIMITS,
  ROOM_CODE_ALPHABET,
  ROOM_CODE_LENGTH,
  type DeltaBatch,
  type EventDef,
  type LeaveReason,
} from "@salas/shared";
import { fail, Room, type Fail, type PlayerState, type RoomTimings } from "./room.js";

export interface RoomManagerOptions extends RoomTimings {
  maxRooms: number;
  now?: () => number;
  /** Gerador de código (injetável para testes). */
  generateCode?: () => string;
}

export interface RoomManagerHooks {
  /** Um batch já versionado a ser emitido para todos da sala. */
  onBatch?(room: Room, batch: DeltaBatch): void;
  /** Jogadores removidos pela varredura (para limpar associações de socket). */
  onPlayersRemoved?(room: Room, removed: { playerId: string; reason: LeaveReason }[]): void;
  /** Sala destruída (TTL / vazia). */
  onRoomDestroyed?(room: Room, reason: string): void;
}

export function randomRoomCode(): string {
  let s = "";
  for (let i = 0; i < ROOM_CODE_LENGTH; i++) s += ROOM_CODE_ALPHABET[randomInt(ROOM_CODE_ALPHABET.length)];
  return s;
}

export const defaultIds = {
  /** Id público curto (não é segredo). */
  playerId: () => randomBytes(6).toString("base64url"),
  /** Segredo de sessão: 32 bytes aleatórios. Nunca é exposto a outros jogadores. */
  sessionToken: () => randomBytes(32).toString("base64url"),
};

export class RoomManager {
  readonly rooms = new Map<string, Room>();
  readonly now: () => number;
  private readonly opts: RoomManagerOptions;
  hooks: RoomManagerHooks = {};

  constructor(opts: RoomManagerOptions) {
    this.opts = opts;
    this.now = opts.now ?? Date.now;
  }

  get size(): number {
    return this.rooms.size;
  }

  get(code: string): Room | undefined {
    return this.rooms.get(code);
  }

  create(input: {
    hostName: string;
    event: EventDef;
    passwordHash?: string | null;
    maxPlayers?: number;
  }): { ok: true; room: Room; player: PlayerState } | Fail {
    if (this.rooms.size >= this.opts.maxRooms) return fail("server_full");
    const gen = this.opts.generateCode ?? randomRoomCode;
    let code = gen();
    for (let tries = 0; this.rooms.has(code); tries++) {
      if (tries > 1000) return fail("server_full");
      code = gen();
    }
    const maxPlayers = Math.min(
      Math.max(input.maxPlayers ?? LIMITS.PLAYERS_PER_ROOM_DEFAULT, 2),
      LIMITS.PLAYERS_PER_ROOM_MAX,
    );
    const room = new Room({
      code,
      event: input.event,
      passwordHash: input.passwordHash ?? null,
      maxPlayers,
      createdAt: this.now(),
      ids: defaultIds,
    });
    const r = room.addPlayer(input.hostName, this.now());
    if (!r.ok) return r;
    // A entrada do criador não gera batch: ele recebe o snapshot (versão 0).
    this.rooms.set(code, room);
    return { ok: true, room, player: r.player };
  }

  destroy(code: string, reason: string): void {
    const room = this.rooms.get(code);
    if (!room) return;
    this.rooms.delete(code);
    this.hooks.onRoomDestroyed?.(room, reason);
  }

  /** Varredura periódica de timers (graça de jogador/host, TTL de sala). */
  sweep(now = this.now()): void {
    for (const room of [...this.rooms.values()]) {
      const r = room.sweep(now, this.opts);
      if (r.removed.length > 0) this.hooks.onPlayersRemoved?.(room, r.removed);
      if (r.destroy) {
        this.destroy(room.code, room.players.size === 0 ? "empty" : "idle_timeout");
        continue;
      }
      const batch = room.commit(r.ops);
      if (batch) this.hooks.onBatch?.(room, batch);
    }
  }
}
