import type { Phase } from "./constants.js";
import type { EventDef, EventInput, EventSummary } from "./event.js";

// ---------------------------------------------------------------------------
// Visão pública do estado da sala
// ---------------------------------------------------------------------------

export interface PlayerPublic {
  id: string;
  name: string;
  color: string;
  is_host: boolean;
  connected: boolean;
  joined_at: number;
}

/** category_id -> player_id -> nominee_id */
export type RevealedVotes = Record<string, Record<string, string>>;

export interface RoomSettings {
  has_password: boolean;
  max_players: number;
}

/**
 * Estado completo enviado APENAS na entrada (room:create / room:join) e em
 * resincronização explícita (room:resync). Depois disso, só deltas.
 */
export interface RoomSnapshot {
  code: string;
  state_version: number;
  phase: Phase;
  host_id: string;
  players: PlayerPublic[];
  event: EventDef;
  focus_category_id: string | null;
  /** Quem já votou em cada categoria (sem revelar em quem). */
  voted: Record<string, string[]>;
  /** Votos revelados (categoria travada). */
  revealed: RevealedVotes;
  /** Vencedor marcado pelo host em cada categoria. */
  winners: Record<string, string>;
  settings: RoomSettings;
  /** Dados privados de quem recebe o snapshot. */
  you: {
    player_id: string;
    votes: Record<string, string>;
  };
}

// ---------------------------------------------------------------------------
// Deltas (incrementais, versionados)
// ---------------------------------------------------------------------------

export type LeaveReason = "left" | "kicked" | "timeout";

export type DeltaOp =
  | { t: "player_joined"; player: PlayerPublic }
  | { t: "player_updated"; player: PlayerPublic }
  | { t: "player_left"; player_id: string; reason: LeaveReason }
  | { t: "host_changed"; host_id: string }
  | { t: "phase"; phase: Phase; focus_category_id: string | null }
  /** Alguém votou/retirou voto (público: só quem, nunca em quem). */
  | { t: "voted"; category_id: string; player_id: string; has_vote: boolean }
  /** Categoria revelada: votos de todos naquela categoria. */
  | { t: "revealed"; category_id: string; votes: Record<string, string> }
  | { t: "winner"; category_id: string; nominee_id: string | null }
  /** Troca de evento (somente no lobby): zera votos/revelações/vencedores. */
  | { t: "event_changed"; event: EventDef };

/**
 * Um lote de operações aplicado atomicamente. `v` é o novo state_version.
 * O cliente aplica somente se v === local + 1; se v > local + 1 há lacuna
 * e ele pede room:resync; se v <= local, ignora (duplicado).
 */
export interface DeltaBatch {
  v: number;
  ops: DeltaOp[];
}

// ---------------------------------------------------------------------------
// Erros
// ---------------------------------------------------------------------------

export type ErrorCode =
  | "bad_request"
  | "rate_limited"
  | "room_not_found"
  | "room_full"
  | "server_full"
  | "wrong_password"
  | "banned"
  | "not_host"
  | "not_in_room"
  | "invalid_phase"
  | "invalid_vote"
  | "category_locked"
  | "event_invalid"
  | "catalog_not_found"
  | "session_invalid"
  | "internal";

export type Ack<T = Record<string, never>> =
  | ({ ok: true } & T)
  | { ok: false; error: ErrorCode; message?: string; details?: string[] };

// ---------------------------------------------------------------------------
// Payloads cliente -> servidor
// ---------------------------------------------------------------------------

export type EventSource = { catalog_id: string } | { custom: EventInput };

export interface CreateRoomPayload {
  name: string;
  password?: string;
  max_players?: number;
  event: EventSource;
}

export interface JoinRoomPayload {
  code: string;
  name: string;
  password?: string;
  /** Presente quando o cliente está reconectando à mesma sala. */
  session_token?: string;
}

export interface JoinedAck {
  session_token: string;
  snapshot: RoomSnapshot;
}

export interface CastVotePayload {
  category_id: string;
  /** null retira o voto. */
  nominee_id: string | null;
}

export interface ImportVotesPayload {
  votes: { category_id: string; nominee_id: string }[];
}

export interface ImportVotesAck {
  applied: number;
  rejected: { category_id: string; nominee_id: string; reason: ErrorCode }[];
  votes: Record<string, string>;
}

// ---------------------------------------------------------------------------
// Mapa de eventos Socket.IO (tipagem forte em ambos os lados)
// ---------------------------------------------------------------------------

export interface ClientToServerEvents {
  "room:create": (p: CreateRoomPayload, ack: (r: Ack<JoinedAck>) => void) => void;
  "room:join": (p: JoinRoomPayload, ack: (r: Ack<JoinedAck>) => void) => void;
  "room:resync": (p: Record<string, never>, ack: (r: Ack<{ snapshot: RoomSnapshot }>) => void) => void;
  "room:leave": (p: Record<string, never>, ack: (r: Ack) => void) => void;

  "vote:cast": (p: CastVotePayload, ack: (r: Ack<{ votes: Record<string, string> }>) => void) => void;
  "vote:import": (p: ImportVotesPayload, ack: (r: Ack<ImportVotesAck>) => void) => void;

  "host:set_event": (p: { event: EventSource }, ack: (r: Ack) => void) => void;
  "host:focus": (p: { category_id: string }, ack: (r: Ack) => void) => void;
  "host:reveal": (p: { category_id: string }, ack: (r: Ack) => void) => void;
  "host:winner": (p: { category_id: string; nominee_id: string | null }, ack: (r: Ack) => void) => void;
  "host:lobby": (p: Record<string, never>, ack: (r: Ack) => void) => void;
  "host:finish": (p: Record<string, never>, ack: (r: Ack) => void) => void;
  "host:kick": (p: { player_id: string }, ack: (r: Ack) => void) => void;
  "host:transfer": (p: { player_id: string }, ack: (r: Ack) => void) => void;
}

export interface ServerToClientEvents {
  "room:delta": (batch: DeltaBatch) => void;
  /** Enviado apenas ao socket expulso, antes de desconectá-lo. */
  "room:kicked": (p: { reason?: string }) => void;
  /** Sala encerrada pelo servidor (ex.: TTL, reinício). */
  "room:closed": (p: { reason: string }) => void;
}

// ---------------------------------------------------------------------------
// HTTP
// ---------------------------------------------------------------------------

/** GET /api/catalog */
export type CatalogListResponse = EventSummary[];
/** GET /api/catalog/:id -> EventDef. GET /health -> { ok: true, uptime_s, rooms } */
export interface HealthResponse {
  ok: true;
  uptime_s: number;
  rooms: number;
}
