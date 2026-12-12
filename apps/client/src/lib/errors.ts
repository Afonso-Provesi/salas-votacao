import type { ErrorCode } from "@salas/shared";

/** Erros que só existem no cliente. */
export type ClientErrorCode = "timeout" | "disconnected" | "server_unreachable";
export type AnyErrorCode = ErrorCode | ClientErrorCode;

const MESSAGES: Record<AnyErrorCode, string> = {
  bad_request: "Algo nos dados enviados não está certo. Confira os campos e tente de novo.",
  rate_limited: "Muitas ações em pouco tempo. Espere alguns segundos e tente de novo.",
  room_not_found: "Sala não encontrada. Confira o código ou peça um novo convite.",
  room_full: "Esta sala está cheia.",
  server_full: "O servidor atingiu o limite de salas. Tente de novo em alguns minutos.",
  wrong_password: "Senha incorreta.",
  banned: "Você foi removido desta sala e não pode voltar.",
  not_host: "Só quem apresenta a sala pode fazer isso.",
  not_in_room: "Você não está mais nesta sala. Entre de novo.",
  invalid_phase: "Isso não pode ser feito neste momento da cerimônia.",
  invalid_vote: "Voto inválido para esta categoria.",
  category_locked: "Esta categoria já foi revelada. Os votos estão travados.",
  event_invalid: "O evento tem problemas e não pode ser usado.",
  catalog_not_found: "Esse evento não existe mais no catálogo.",
  session_invalid: "Sua sessão expirou. Entre na sala de novo.",
  internal: "Erro no servidor. Tente de novo.",
  timeout: "O servidor demorou para responder. Verifique a conexão e tente de novo.",
  disconnected: "Sem conexão com o servidor. Tentando reconectar…",
  server_unreachable: "Não foi possível falar com o servidor. Verifique sua internet e tente de novo.",
};

export const ALL_ERROR_CODES = Object.keys(MESSAGES) as AnyErrorCode[];

export function errorMessage(code: string, fallback?: string): string {
  return (MESSAGES as Record<string, string>)[code] ?? fallback ?? MESSAGES.internal;
}

export interface FailedAck {
  ok: false;
  error: AnyErrorCode;
  message?: string;
  details?: string[];
}

export function describeFailure(r: FailedAck): string {
  const base = errorMessage(r.error, r.message);
  if (r.details && r.details.length > 0) return `${base} (${r.details.slice(0, 3).join("; ")})`;
  return base;
}
