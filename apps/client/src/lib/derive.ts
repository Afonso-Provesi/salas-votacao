import type { CategoryDef, Phase, PlayerPublic, RoomSnapshot } from "@salas/shared";

export const PHASE_LABEL: Record<Phase, string> = {
  lobby: "Antes da cerimônia",
  category_focus: "Votação aberta",
  reveal_votes: "Votos revelados",
  winner_selected: "Vencedor anunciado",
  finished: "Cerimônia encerrada",
};

export type CategoryStatus = "pending" | "revealed" | "winner";

export function categoryStatus(s: RoomSnapshot, categoryId: string): CategoryStatus {
  if (s.winners[categoryId]) return "winner";
  if (s.revealed[categoryId]) return "revealed";
  return "pending";
}

export function isLocked(s: RoomSnapshot, categoryId: string): boolean {
  return s.revealed[categoryId] !== undefined;
}

export function isHost(s: RoomSnapshot): boolean {
  return s.you.player_id === s.host_id;
}

export function focusCategory(s: RoomSnapshot): CategoryDef | null {
  if (!s.focus_category_id) return null;
  return s.event.categories.find((c) => c.id === s.focus_category_id) ?? null;
}

export function sortedCategories(s: RoomSnapshot): CategoryDef[] {
  return [...s.event.categories].sort((a, b) => a.order - b.order);
}

export function playersById(s: RoomSnapshot): Map<string, PlayerPublic> {
  return new Map(s.players.map((p) => [p.id, p]));
}

/** Quantas categorias cada jogador já votou (público, via `voted`). */
export function votedCountByPlayer(s: RoomSnapshot): Map<string, number> {
  const m = new Map<string, number>();
  for (const ids of Object.values(s.voted)) for (const id of ids) m.set(id, (m.get(id) ?? 0) + 1);
  return m;
}

/** Votos revelados agrupados por indicado. */
export function votersByNominee(s: RoomSnapshot, categoryId: string): Map<string, string[]> {
  const m = new Map<string, string[]>();
  const votes = s.revealed[categoryId];
  if (!votes) return m;
  for (const [playerId, nomineeId] of Object.entries(votes)) {
    const list = m.get(nomineeId) ?? [];
    list.push(playerId);
    m.set(nomineeId, list);
  }
  return m;
}

export function myVoteCount(s: RoomSnapshot): number {
  const ids = new Set(s.event.categories.map((c) => c.id));
  return Object.keys(s.you.votes).filter((id) => ids.has(id)).length;
}

export function inviteLink(code: string): string {
  const url = new URL(window.location.href);
  url.search = "";
  url.hash = "";
  url.searchParams.set("sala", code);
  return url.toString();
}

/** Cor de texto legível sobre uma cor de fundo (hex). */
export function readableOn(hex: string): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return "#000";
  const n = parseInt(m[1]!, 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  const lum = 0.2126 * ch[0]! + 0.7152 * ch[1]! + 0.0722 * ch[2]!;
  return lum > 0.22 ? "#000" : "#fff";
}
