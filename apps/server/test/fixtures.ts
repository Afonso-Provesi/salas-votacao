import { parseEvent, type EventDef, type RoomSnapshot } from "@salas/shared";
import { Room } from "../src/domain/room.js";

export const rawEventA = {
  schema_version: 1,
  id: "fixture-awards",
  event_version: 1,
  name: "Fixture Awards",
  categories: [
    {
      id: "goty",
      name: "Game of the Year",
      order: 0,
      nominees: [
        { id: "alpha", name: "Alpha" },
        { id: "beta", name: "Beta" },
        { id: "gamma", name: "Gamma" },
      ],
    },
    {
      id: "score",
      name: "Best Score",
      order: 1,
      nominees: [
        { id: "alpha", name: "Alpha" },
        { id: "delta", name: "Delta" },
      ],
    },
    {
      id: "indie",
      name: "Best Indie",
      order: 2,
      nominees: [
        { id: "epsilon", name: "Epsilon" },
        { id: "zeta", name: "Zeta" },
        { id: "eta", name: "Eta" },
      ],
    },
  ],
};

export const rawEventB = {
  schema_version: 1,
  id: "fixture-b",
  event_version: 2,
  name: "Fixture B",
  official: true, // deve ser forçado para false quando custom
  categories: [
    { id: "x", name: "X", order: 0, nominees: [{ id: "x1", name: "X1" }, { id: "x2", name: "X2" }] },
    { id: "y", name: "Y", order: 1, nominees: [{ id: "y1", name: "Y1" }, { id: "y2", name: "Y2" }] },
  ],
};

export function mustParse(raw: unknown): EventDef {
  const r = parseEvent(raw);
  if (!r.ok) throw new Error(r.errors.join("; "));
  return r.value;
}

export const eventA = mustParse(rawEventA);
export const eventB = mustParse(rawEventB);

export function seqIds() {
  let p = 0;
  let t = 0;
  return {
    playerId: () => `p${++p}`,
    sessionToken: () => `token-${++t}-${"x".repeat(32)}`,
  };
}

export function makeRoom(event: EventDef = eventA, maxPlayers = 20): Room {
  return new Room({ code: "ABCDEF", event, createdAt: 0, maxPlayers, ids: seqIds() });
}

/** Normaliza para comparação: ignora you.votes, ordem de players e de listas em voted. */
export function normalize(s: RoomSnapshot) {
  const voted: Record<string, string[]> = {};
  for (const [k, v] of Object.entries(s.voted)) if (v.length > 0) voted[k] = [...v].sort();
  return {
    ...s,
    you: { player_id: s.you.player_id },
    players: [...s.players].sort((a, b) => a.id.localeCompare(b.id)),
    voted,
  };
}

/** PRNG determinístico (mulberry32). */
export function rng(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    int: (n: number) => Math.floor(next() * n),
    pick: <T>(arr: readonly T[]): T => arr[Math.floor(next() * arr.length)]!,
    chance: (p: number) => next() < p,
  };
}
