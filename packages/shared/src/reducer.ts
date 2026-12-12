import type { DeltaBatch, DeltaOp, RoomSnapshot } from "./protocol.js";

export type ApplyResult =
  | { kind: "applied"; state: RoomSnapshot }
  | { kind: "duplicate" }
  /** Lacuna detectada: o cliente deve chamar room:resync. */
  | { kind: "gap"; expected: number; got: number };

/**
 * Aplica um lote de deltas à visão local. Função pura (não muta `state`),
 * usada pelo cliente e pelos testes de consistência servidor x cliente.
 */
export function applyDeltaBatch(state: RoomSnapshot, batch: DeltaBatch): ApplyResult {
  if (batch.v <= state.state_version) return { kind: "duplicate" };
  if (batch.v !== state.state_version + 1) {
    return { kind: "gap", expected: state.state_version + 1, got: batch.v };
  }
  let next: RoomSnapshot = { ...state, state_version: batch.v };
  for (const op of batch.ops) next = applyOp(next, op);
  return { kind: "applied", state: next };
}

function applyOp(s: RoomSnapshot, op: DeltaOp): RoomSnapshot {
  switch (op.t) {
    case "player_joined":
      if (s.players.some((p) => p.id === op.player.id)) {
        return { ...s, players: s.players.map((p) => (p.id === op.player.id ? op.player : p)) };
      }
      return { ...s, players: [...s.players, op.player] };

    case "player_updated":
      return { ...s, players: s.players.map((p) => (p.id === op.player.id ? op.player : p)) };

    case "player_left": {
      const voted: Record<string, string[]> = {};
      for (const [cat, ids] of Object.entries(s.voted)) voted[cat] = ids.filter((id) => id !== op.player_id);
      return { ...s, players: s.players.filter((p) => p.id !== op.player_id), voted };
    }

    case "host_changed":
      return {
        ...s,
        host_id: op.host_id,
        players: s.players.map((p) => ({ ...p, is_host: p.id === op.host_id })),
      };

    case "phase":
      return { ...s, phase: op.phase, focus_category_id: op.focus_category_id };

    case "voted": {
      const current = s.voted[op.category_id] ?? [];
      const has = current.includes(op.player_id);
      let list = current;
      if (op.has_vote && !has) list = [...current, op.player_id];
      if (!op.has_vote && has) list = current.filter((id) => id !== op.player_id);
      return { ...s, voted: { ...s.voted, [op.category_id]: list } };
    }

    case "revealed":
      return { ...s, revealed: { ...s.revealed, [op.category_id]: op.votes } };

    case "winner": {
      const winners = { ...s.winners };
      if (op.nominee_id === null) delete winners[op.category_id];
      else winners[op.category_id] = op.nominee_id;
      return { ...s, winners };
    }

    case "event_changed":
      return {
        ...s,
        event: op.event,
        voted: {},
        revealed: {},
        winners: {},
        focus_category_id: null,
        you: { ...s.you, votes: {} },
      };
  }
}

/** Placar: acertos por jogador considerando categorias com vencedor e votos revelados. */
export function computeScores(s: Pick<RoomSnapshot, "revealed" | "winners" | "players">): {
  player_id: string;
  correct: number;
  judged: number;
}[] {
  const rows = s.players.map((p) => {
    let correct = 0;
    let judged = 0;
    for (const [cat, winner] of Object.entries(s.winners)) {
      const vote = s.revealed[cat]?.[p.id];
      if (vote === undefined) continue;
      judged++;
      if (vote === winner) correct++;
    }
    return { player_id: p.id, correct, judged };
  });
  return rows.sort((a, b) => b.correct - a.correct || a.judged - b.judged);
}
