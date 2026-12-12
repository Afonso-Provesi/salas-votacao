import {
  indexEvent,
  isValidVote,
  LIMITS,
  normalizeText,
  PLAYER_COLORS,
  sanitizeDisplayText,
  type DeltaBatch,
  type DeltaOp,
  type ErrorCode,
  type EventDef,
  type EventIndex,
  type LeaveReason,
  type Phase,
  type PlayerPublic,
  type RoomSnapshot,
} from "@salas/shared";

/**
 * Domínio PURO de uma sala (sem socket.io, sem timers, sem I/O).
 * Cada mutação devolve as DeltaOp[] correspondentes (ou um erro tipado);
 * a camada de transporte chama `commit(ops)` (stateVersion++) e emite UM batch.
 */

export interface PlayerState {
  id: string;
  name: string;
  color: string;
  joinedAt: number;
  sessionToken: string;
  connected: boolean;
  disconnectedAt: number | null;
}

export interface Fail {
  ok: false;
  error: ErrorCode;
  message?: string;
  details?: string[];
}

export type Result<T = object> = ({ ok: true; ops: DeltaOp[] } & T) | Fail;

export interface RoomTimings {
  playerGraceMs: number;
  hostGraceMs: number;
  roomIdleTtlMs: number;
}

export interface RoomOptions {
  code: string;
  event: EventDef;
  passwordHash?: string | null;
  maxPlayers?: number;
  createdAt: number;
  /** Gerador de ids/tokens (injetável para testes determinísticos). */
  ids: { playerId(): string; sessionToken(): string };
}

export interface SweepResult {
  ops: DeltaOp[];
  removed: { playerId: string; reason: LeaveReason }[];
  destroy: boolean;
}

export const fail = (error: ErrorCode, message?: string, details?: string[]): Fail => ({
  ok: false,
  error,
  ...(message ? { message } : {}),
  ...(details ? { details } : {}),
});

function nameKey(name: string): string {
  return normalizeText(name) || name.toLowerCase();
}

/** Corta por code points até caber em `max` unidades UTF-16. */
function truncate(s: string, max: number): string {
  if (s.length <= max) return s;
  const cps = Array.from(s);
  while (cps.join("").length > max) cps.pop();
  return cps.join("").trimEnd();
}

export class Room {
  readonly code: string;
  readonly passwordHash: string | null;
  readonly maxPlayers: number;
  readonly createdAt: number;

  phase: Phase = "lobby";
  hostId = "";
  readonly players = new Map<string, PlayerState>();
  event: EventDef;
  index: EventIndex;
  focusCategoryId: string | null = null;
  /** categoryId -> playerId -> nomineeId */
  readonly votes = new Map<string, Map<string, string>>();
  /** categoryId -> (playerId -> nomineeId), congelado no momento da revelação. */
  readonly revealed = new Map<string, Record<string, string>>();
  readonly winners = new Map<string, string>();
  readonly bannedTokens = new Set<string>();
  stateVersion = 0;

  private readonly ids: RoomOptions["ids"];
  private readonly tokenIndex = new Map<string, string>(); // sessionToken -> playerId

  constructor(opts: RoomOptions) {
    this.code = opts.code;
    this.passwordHash = opts.passwordHash ?? null;
    this.maxPlayers = opts.maxPlayers ?? LIMITS.PLAYERS_PER_ROOM_DEFAULT;
    this.createdAt = opts.createdAt;
    this.event = opts.event;
    this.index = indexEvent(opts.event);
    this.ids = opts.ids;
  }

  // -------------------------------------------------------------------------
  // Consultas
  // -------------------------------------------------------------------------

  get hasPassword(): boolean {
    return this.passwordHash !== null;
  }

  playerByToken(token: string): PlayerState | undefined {
    const id = this.tokenIndex.get(token);
    return id ? this.players.get(id) : undefined;
  }

  isBanned(token: string | undefined): boolean {
    return token !== undefined && this.bannedTokens.has(token);
  }

  isFull(): boolean {
    return this.players.size >= this.maxPlayers;
  }

  connectedCount(): number {
    let n = 0;
    for (const p of this.players.values()) if (p.connected) n++;
    return n;
  }

  publicPlayer(p: PlayerState): PlayerPublic {
    return {
      id: p.id,
      name: p.name,
      color: p.color,
      is_host: p.id === this.hostId,
      connected: p.connected,
      joined_at: p.joinedAt,
    };
  }

  votesOf(playerId: string): Record<string, string> {
    const out: Record<string, string> = {};
    for (const [cat, m] of this.votes) {
      const v = m.get(playerId);
      if (v !== undefined) out[cat] = v;
    }
    return out;
  }

  snapshotFor(playerId: string): RoomSnapshot {
    const voted: Record<string, string[]> = {};
    for (const [cat, m] of this.votes) {
      const ids = [...m.keys()].filter((id) => this.players.has(id));
      if (ids.length > 0) voted[cat] = ids;
    }
    const revealed: Record<string, Record<string, string>> = {};
    for (const [cat, v] of this.revealed) revealed[cat] = { ...v };
    return {
      code: this.code,
      state_version: this.stateVersion,
      phase: this.phase,
      host_id: this.hostId,
      players: [...this.players.values()].map((p) => this.publicPlayer(p)),
      event: this.event,
      focus_category_id: this.focusCategoryId,
      voted,
      revealed,
      winners: Object.fromEntries(this.winners),
      settings: { has_password: this.hasPassword, max_players: this.maxPlayers },
      you: { player_id: playerId, votes: this.votesOf(playerId) },
    };
  }

  /** Incrementa a versão e devolve o batch a emitir (null se não houver ops). */
  commit(ops: DeltaOp[]): DeltaBatch | null {
    if (ops.length === 0) return null;
    this.stateVersion++;
    return { v: this.stateVersion, ops };
  }

  // -------------------------------------------------------------------------
  // Entrada / saída / conexão
  // -------------------------------------------------------------------------

  private uniqueName(base: string): string {
    const taken = new Set([...this.players.values()].map((p) => nameKey(p.name)));
    if (!taken.has(nameKey(base))) return base;
    for (let k = 2; ; k++) {
      const suffix = ` ${k}`;
      const candidate = truncate(base, LIMITS.PLAYER_NAME_MAX_LEN - suffix.length) + suffix;
      if (!taken.has(nameKey(candidate))) return candidate;
    }
  }

  private nextColor(): string {
    const used = new Set([...this.players.values()].map((p) => p.color));
    const free = PLAYER_COLORS.find((c) => !used.has(c));
    return free ?? PLAYER_COLORS[this.players.size % PLAYER_COLORS.length]!;
  }

  /** Novo jogador (não trata reconexão; ver `reconnect`). */
  addPlayer(rawName: string, now: number): Result<{ player: PlayerState }> {
    if (this.isFull()) return fail("room_full");
    const name = sanitizeDisplayText(rawName);
    if (name.length < LIMITS.PLAYER_NAME_MIN_LEN || name.length > LIMITS.PLAYER_NAME_MAX_LEN) {
      return fail("bad_request", "nome inválido");
    }
    let token = this.ids.sessionToken();
    while (this.tokenIndex.has(token) || this.bannedTokens.has(token)) token = this.ids.sessionToken();
    let id = this.ids.playerId();
    while (this.players.has(id)) id = this.ids.playerId();
    const player: PlayerState = {
      id,
      name: this.uniqueName(name),
      color: this.nextColor(),
      joinedAt: now,
      sessionToken: token,
      connected: true,
      disconnectedAt: null,
    };
    this.players.set(id, player);
    this.tokenIndex.set(token, id);
    if (!this.hostId) this.hostId = id;
    return { ok: true, ops: [{ t: "player_joined", player: this.publicPlayer(player) }], player };
  }

  reconnect(playerId: string): Result {
    const p = this.players.get(playerId);
    if (!p) return fail("session_invalid");
    if (p.connected) return { ok: true, ops: [] };
    p.connected = true;
    p.disconnectedAt = null;
    return { ok: true, ops: [{ t: "player_updated", player: this.publicPlayer(p) }] };
  }

  disconnect(playerId: string, now: number): Result {
    const p = this.players.get(playerId);
    if (!p) return fail("not_in_room");
    if (!p.connected) return { ok: true, ops: [] };
    p.connected = false;
    p.disconnectedAt = now;
    return { ok: true, ops: [{ t: "player_updated", player: this.publicPlayer(p) }] };
  }

  /** Conectado mais antigo (exceto `exclude`); se ninguém conectado e `allowDisconnected`, o mais antigo. */
  private pickHost(exclude: string, allowDisconnected: boolean): PlayerState | undefined {
    const candidates = [...this.players.values()]
      .filter((p) => p.id !== exclude)
      .sort((a, b) => a.joinedAt - b.joinedAt);
    return candidates.find((p) => p.connected) ?? (allowDisconnected ? candidates[0] : undefined);
  }

  /** Remove o jogador; votos não revelados são descartados (os revelados ficam em `revealed`). */
  removePlayer(playerId: string, reason: LeaveReason): Result<{ empty: boolean }> {
    const p = this.players.get(playerId);
    if (!p) return fail("not_in_room");
    const ops: DeltaOp[] = [];
    for (const m of this.votes.values()) m.delete(playerId);
    this.players.delete(playerId);
    this.tokenIndex.delete(p.sessionToken);
    ops.push({ t: "player_left", player_id: playerId, reason });
    if (this.hostId === playerId) {
      const next = this.pickHost(playerId, true);
      this.hostId = next?.id ?? "";
      if (next) ops.push({ t: "host_changed", host_id: next.id });
    }
    return { ok: true, ops, empty: this.players.size === 0 };
  }

  // -------------------------------------------------------------------------
  // Votos
  // -------------------------------------------------------------------------

  private checkVote(categoryId: string, nomineeId: string | null): Fail | null {
    if (!this.index.categories.has(categoryId)) return fail("invalid_vote", "categoria inexistente");
    if (this.phase === "finished") return fail("invalid_phase");
    if (this.revealed.has(categoryId)) return fail("category_locked");
    if (nomineeId !== null && !isValidVote(this.index, categoryId, nomineeId)) return fail("invalid_vote");
    return null;
  }

  /** Aplica um voto já validado; devolve a op pública se o status votou/não votou mudou. */
  private applyVote(playerId: string, categoryId: string, nomineeId: string | null): DeltaOp | null {
    let m = this.votes.get(categoryId);
    const had = m?.has(playerId) ?? false;
    if (nomineeId === null) {
      if (!had) return null;
      m!.delete(playerId);
      if (m!.size === 0) this.votes.delete(categoryId);
      return { t: "voted", category_id: categoryId, player_id: playerId, has_vote: false };
    }
    if (!m) {
      m = new Map();
      this.votes.set(categoryId, m);
    }
    m.set(playerId, nomineeId);
    return had ? null : { t: "voted", category_id: categoryId, player_id: playerId, has_vote: true };
  }

  castVote(playerId: string, categoryId: string, nomineeId: string | null): Result<{ votes: Record<string, string> }> {
    if (!this.players.has(playerId)) return fail("not_in_room");
    const err = this.checkVote(categoryId, nomineeId);
    if (err) return err;
    const op = this.applyVote(playerId, categoryId, nomineeId);
    return { ok: true, ops: op ? [op] : [], votes: this.votesOf(playerId) };
  }

  importVotes(
    playerId: string,
    items: { category_id: string; nominee_id: string }[],
  ): Result<{
    applied: number;
    rejected: { category_id: string; nominee_id: string; reason: ErrorCode }[];
    votes: Record<string, string>;
  }> {
    if (!this.players.has(playerId)) return fail("not_in_room");
    // Uma op final por categoria (estado final), evitando ops redundantes.
    const before = new Map<string, boolean>();
    const rejected: { category_id: string; nominee_id: string; reason: ErrorCode }[] = [];
    let applied = 0;
    for (const it of items) {
      const err = this.checkVote(it.category_id, it.nominee_id);
      if (err) {
        rejected.push({ category_id: it.category_id, nominee_id: it.nominee_id, reason: err.error });
        continue;
      }
      if (!before.has(it.category_id)) {
        before.set(it.category_id, this.votes.get(it.category_id)?.has(playerId) ?? false);
      }
      this.applyVote(playerId, it.category_id, it.nominee_id);
      applied++;
    }
    const ops: DeltaOp[] = [];
    for (const [cat, had] of before) {
      const has = this.votes.get(cat)?.has(playerId) ?? false;
      if (had !== has) ops.push({ t: "voted", category_id: cat, player_id: playerId, has_vote: has });
    }
    return { ok: true, ops, applied, rejected, votes: this.votesOf(playerId) };
  }

  // -------------------------------------------------------------------------
  // Ações do host
  // -------------------------------------------------------------------------

  private requireHost(byId: string): Fail | null {
    if (!this.players.has(byId)) return fail("not_in_room");
    if (this.hostId !== byId) return fail("not_host");
    return null;
  }

  private requireCategory(categoryId: string): Fail | null {
    return this.index.categories.has(categoryId) ? null : fail("bad_request", "categoria inexistente");
  }

  private phaseOp(phase: Phase, focus: string | null): DeltaOp[] {
    if (this.phase === phase && this.focusCategoryId === focus) return [];
    this.phase = phase;
    this.focusCategoryId = focus;
    return [{ t: "phase", phase, focus_category_id: focus }];
  }

  setEvent(byId: string, event: EventDef): Result {
    const err = this.requireHost(byId);
    if (err) return err;
    if (this.phase !== "lobby") return fail("invalid_phase");
    this.event = event;
    this.index = indexEvent(event);
    this.votes.clear();
    this.revealed.clear();
    this.winners.clear();
    this.focusCategoryId = null;
    return { ok: true, ops: [{ t: "event_changed", event }] };
  }

  focus(byId: string, categoryId: string): Result {
    const err = this.requireHost(byId) ?? this.requireCategory(categoryId);
    if (err) return err;
    if (this.phase === "finished") return fail("invalid_phase");
    return { ok: true, ops: this.phaseOp("category_focus", categoryId) };
  }

  /** Votos atuais (jogadores presentes) de uma categoria. */
  private currentVotes(categoryId: string): Record<string, string> {
    const out: Record<string, string> = {};
    for (const [pid, nid] of this.votes.get(categoryId) ?? []) {
      if (this.players.has(pid)) out[pid] = nid;
    }
    return out;
  }

  reveal(byId: string, categoryId: string): Result {
    const err = this.requireHost(byId) ?? this.requireCategory(categoryId);
    if (err) return err;
    if (this.phase === "finished" || this.phase === "lobby") return fail("invalid_phase");
    const ops: DeltaOp[] = [];
    if (!this.revealed.has(categoryId)) {
      const votes = this.currentVotes(categoryId);
      this.revealed.set(categoryId, votes);
      ops.push({ t: "revealed", category_id: categoryId, votes: { ...votes } });
    }
    ops.push(...this.phaseOp("reveal_votes", categoryId));
    return { ok: true, ops };
  }

  /** Em 'finished' o vencedor pode ser corrigido sem sair da fase. */
  winner(byId: string, categoryId: string, nomineeId: string | null): Result {
    const err = this.requireHost(byId) ?? this.requireCategory(categoryId);
    if (err) return err;
    if (!this.revealed.has(categoryId)) return fail("invalid_phase", "categoria ainda não revelada");
    if (nomineeId !== null && !isValidVote(this.index, categoryId, nomineeId)) return fail("invalid_vote");
    const ops: DeltaOp[] = [];
    const current = this.winners.get(categoryId) ?? null;
    if (current !== nomineeId) {
      if (nomineeId === null) this.winners.delete(categoryId);
      else this.winners.set(categoryId, nomineeId);
      ops.push({ t: "winner", category_id: categoryId, nominee_id: nomineeId });
    }
    if (this.phase !== "finished") ops.push(...this.phaseOp("winner_selected", categoryId));
    return { ok: true, ops };
  }

  toLobby(byId: string): Result {
    const err = this.requireHost(byId);
    if (err) return err;
    return { ok: true, ops: this.phaseOp("lobby", null) };
  }

  finish(byId: string): Result {
    const err = this.requireHost(byId);
    if (err) return err;
    if (this.phase === "finished") return { ok: true, ops: [] };
    const ops: DeltaOp[] = [];
    for (const cat of this.event.categories) {
      if (this.revealed.has(cat.id)) continue;
      const votes = this.currentVotes(cat.id);
      if (Object.keys(votes).length === 0) continue;
      this.revealed.set(cat.id, votes);
      ops.push({ t: "revealed", category_id: cat.id, votes: { ...votes } });
    }
    ops.push(...this.phaseOp("finished", null));
    return { ok: true, ops };
  }

  kick(byId: string, targetId: string): Result<{ target: PlayerState }> {
    const err = this.requireHost(byId);
    if (err) return err;
    if (byId === targetId) return fail("bad_request", "não é possível expulsar a si mesmo");
    const target = this.players.get(targetId);
    if (!target) return fail("not_in_room", "jogador não está na sala");
    this.bannedTokens.add(target.sessionToken);
    const r = this.removePlayer(targetId, "kicked");
    if (!r.ok) return r;
    return { ok: true, ops: r.ops, target };
  }

  transferHost(byId: string, targetId: string): Result {
    const err = this.requireHost(byId);
    if (err) return err;
    if (!this.players.has(targetId)) return fail("not_in_room", "jogador não está na sala");
    if (targetId === this.hostId) return { ok: true, ops: [] };
    this.hostId = targetId;
    return { ok: true, ops: [{ t: "host_changed", host_id: targetId }] };
  }

  // -------------------------------------------------------------------------
  // Timers (chamado periodicamente pelo RoomManager com o relógio injetado)
  // -------------------------------------------------------------------------

  sweep(now: number, t: RoomTimings): SweepResult {
    const ops: DeltaOp[] = [];
    const removed: SweepResult["removed"] = [];
    for (const p of [...this.players.values()]) {
      if (!p.connected && p.disconnectedAt !== null && now - p.disconnectedAt > t.playerGraceMs) {
        const r = this.removePlayer(p.id, "timeout");
        if (r.ok) {
          ops.push(...r.ops);
          removed.push({ playerId: p.id, reason: "timeout" });
        }
      }
    }
    if (this.players.size === 0) return { ops, removed, destroy: true };

    const host = this.players.get(this.hostId);
    if (host && !host.connected && host.disconnectedAt !== null && now - host.disconnectedAt > t.hostGraceMs) {
      const next = this.pickHost(host.id, false);
      if (next) {
        this.hostId = next.id;
        ops.push({ t: "host_changed", host_id: next.id });
      }
    }

    let destroy = false;
    if (this.connectedCount() === 0) {
      let lastSeen = this.createdAt;
      for (const p of this.players.values()) lastSeen = Math.max(lastSeen, p.disconnectedAt ?? now);
      destroy = now - lastSeen > t.roomIdleTtlMs;
    }
    return { ops, removed, destroy };
  }
}
