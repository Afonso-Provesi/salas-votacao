/**
 * Limites e constantes compartilhados entre cliente e servidor.
 * O servidor é a autoridade: o cliente usa os mesmos valores apenas para
 * validar cedo e dar feedback rápido ao usuário.
 */
export const SCHEMA_VERSION = 1 as const;

export const LIMITS = {
  /** Tamanho máximo (bytes) de um JSON de evento serializado. */
  EVENT_JSON_MAX_BYTES: 256 * 1024,
  /** Tamanho máximo (bytes) de um JSON de cédula importado. */
  BALLOT_JSON_MAX_BYTES: 64 * 1024,
  /** Tamanho máximo de qualquer mensagem Socket.IO (maxHttpBufferSize). */
  SOCKET_MAX_PAYLOAD_BYTES: 300 * 1024,

  CATEGORIES_MAX: 60,
  NOMINEES_PER_CATEGORY_MIN: 2,
  NOMINEES_PER_CATEGORY_MAX: 12,
  ALIASES_MAX: 10,
  ALIAS_MAX_LEN: 60,
  NAME_MAX_LEN: 120,
  DESCRIPTION_MAX_LEN: 500,
  URL_MAX_LEN: 500,
  ID_MAX_LEN: 64,

  PLAYER_NAME_MIN_LEN: 1,
  PLAYER_NAME_MAX_LEN: 24,
  PASSWORD_MAX_LEN: 64,
  PLAYERS_PER_ROOM_DEFAULT: 20,
  PLAYERS_PER_ROOM_MAX: 50,
  ROOMS_MAX: 200,
} as const;

export const ROOM_CODE_LENGTH = 6;
/** Sem caracteres ambíguos (0/O, 1/I/L). */
export const ROOM_CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

export const ID_REGEX = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;
export const ROOM_CODE_REGEX = new RegExp(`^[${ROOM_CODE_ALPHABET}]{${ROOM_CODE_LENGTH}}$`);

/** Tempos padrão (ms). O servidor pode sobrescrever via variáveis de ambiente. */
export const TIMINGS = {
  /** Jogador desconectado mantém lugar e votos por este tempo. */
  PLAYER_GRACE_MS: 10 * 60 * 1000,
  /** Se o host ficar desconectado por este tempo, a liderança é transferida. */
  HOST_GRACE_MS: 60 * 1000,
  /** Sala sem nenhum jogador conectado é destruída após este tempo. */
  ROOM_IDLE_TTL_MS: 15 * 60 * 1000,
} as const;

export const PHASES = [
  "lobby",
  "category_focus",
  "reveal_votes",
  "winner_selected",
  "finished",
] as const;
export type Phase = (typeof PHASES)[number];

/** Paleta de cores atribuída aos jogadores (ordem de entrada). */
export const PLAYER_COLORS = [
  "#e6194b", "#3cb44b", "#ffe119", "#4363d8", "#f58231",
  "#911eb4", "#46f0f0", "#f032e6", "#bcf60c", "#fabebe",
  "#008080", "#e6beff", "#9a6324", "#fffac8", "#800000",
  "#aaffc3", "#808000", "#ffd8b1", "#000075", "#808080",
] as const;
