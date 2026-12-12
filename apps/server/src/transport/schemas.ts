import { z } from "zod";
import { LIMITS } from "@salas/shared";

/**
 * Schemas dos payloads cliente -> servidor. Nada vindo do cliente é confiável:
 * tudo passa por aqui antes de chegar ao domínio. O evento custom é validado
 * depois com parseEvent (schema completo do shared).
 */
const id = z.string().min(1).max(LIMITS.ID_MAX_LEN);
const playerName = z.string().min(1).max(LIMITS.PLAYER_NAME_MAX_LEN * 4); // tamanho final checado após sanitizar
const password = z.string().max(LIMITS.PASSWORD_MAX_LEN);
const sessionToken = z.string().min(16).max(128).regex(/^[A-Za-z0-9_-]+$/);

export const eventSourceSchema = z.union([
  z.object({ catalog_id: id }).strict(),
  z.object({ custom: z.unknown().refine((v) => v !== undefined, "custom obrigatório") }).strict(),
]);

export const createRoomSchema = z
  .object({
    name: playerName,
    password: password.optional(),
    max_players: z.number().int().min(2).max(LIMITS.PLAYERS_PER_ROOM_MAX).optional(),
    event: eventSourceSchema,
  })
  .strict();

export const joinRoomSchema = z
  .object({
    code: z.string().min(1).max(16),
    name: playerName,
    password: password.optional(),
    session_token: sessionToken.optional(),
  })
  .strict();

/** Payloads vazios: aceita objeto (ignorado) ou ausente. */
export const emptySchema = z.union([z.object({}).passthrough(), z.undefined(), z.null()]);

export const castVoteSchema = z.object({ category_id: id, nominee_id: id.nullable() }).strict();

export const importVotesSchema = z
  .object({
    votes: z
      .array(z.object({ category_id: id, nominee_id: id }).strict())
      .max(LIMITS.CATEGORIES_MAX * 2),
  })
  .strict();

export const setEventSchema = z.object({ event: eventSourceSchema }).strict();
export const categorySchema = z.object({ category_id: id }).strict();
export const winnerSchema = z.object({ category_id: id, nominee_id: id.nullable() }).strict();
export const playerTargetSchema = z.object({ player_id: z.string().min(1).max(64) }).strict();
