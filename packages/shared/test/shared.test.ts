import { describe, expect, it } from "vitest";
import {
  applyDeltaBatch,
  computeScores,
  exportBallot,
  matchBallot,
  normalizeText,
  parseBallotJson,
  parseEvent,
  parseEventJson,
  type EventDef,
  type RoomSnapshot,
} from "../src/index.js";
import { sampleEventInput } from "./fixtures.js";

function event(): EventDef {
  const r = parseEvent(sampleEventInput);
  if (!r.ok) throw new Error(r.errors.join("; "));
  return r.value;
}

describe("normalizeText", () => {
  it("remove acentos, pontuação e caixa", () => {
    expect(normalizeText("Pokémon Legends: Z-A")).toBe("pokemon legends z a");
    expect(normalizeText("  Ratchet & Clank ")).toBe("ratchet and clank");
  });
});

describe("eventSchema", () => {
  it("aceita evento válido e aplica defaults", () => {
    const ev = event();
    expect(ev.official).toBe(false);
    expect(ev.categories[0]!.nominees).toHaveLength(3);
  });

  it("rejeita ids duplicados, urls inseguras e ids inválidos", () => {
    const bad = structuredClone(sampleEventInput) as any;
    bad.categories[1].id = "game-of-the-year";
    bad.categories[0].nominees[0].image_url = "javascript:alert(1)";
    bad.categories[0].nominees[1].id = "Hades II";
    const r = parseEvent(bad);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.length).toBeGreaterThanOrEqual(3);
  });

  it("rejeita JSON acima do limite", () => {
    const r = parseEventJson("x".repeat(300 * 1024));
    expect(r.ok).toBe(false);
  });

  it("sanitiza caracteres de controle em nomes", () => {
    const raw = structuredClone(sampleEventInput) as any;
    raw.name = "Mini\u0000 ‮Awards";
    const r = parseEvent(raw);
    expect(r.ok && r.value.name).toBe("Mini Awards");
  });
});

describe("ballot matching", () => {
  it("round-trip export -> import é compatível total", () => {
    const ev = event();
    const ballot = exportBallot(ev, { "game-of-the-year": "hades-ii" }, "Afonso");
    const parsed = parseBallotJson(JSON.stringify(ballot));
    expect(parsed.ok).toBe(true);
    const rep = matchBallot(ev, parsed.ok ? parsed.value : ballot);
    expect(rep.status).toBe("full");
    expect(rep.missing_category_ids).toEqual(["best-score-and-music"]);
  });

  it("usa fallback por nome, alias e fuzzy com relatório parcial", () => {
    const ev = event();
    const rep = matchBallot(ev, {
      schema_version: 1,
      kind: "ballot",
      event_id: "mini-awards",
      votes: [
        { category_name: "GOTY", nominee_name: "Silksong" }, // alias + alias
        { category_name: "Best Score & Music", nominee_name: "Death Stranding 2: On The Beech" }, // fuzzy
        { category_id: "inexistente", nominee_id: "x" },
      ],
    });
    expect(rep.matched).toHaveLength(2);
    expect(rep.matched[0]).toMatchObject({ nominee_id: "hollow-knight-silksong", nominee_method: "alias" });
    expect(rep.matched[1]!.needs_review).toBe(true);
    expect(rep.unmatched[0]!.reason).toBe("category_not_found");
    expect(rep.status).toBe("partial");
  });

  it("marca inválida quando nada casa e detecta evento diferente", () => {
    const rep = matchBallot(event(), {
      schema_version: 1,
      kind: "ballot",
      event_id: "outro",
      votes: [{ category_id: "nada", nominee_id: "nada" }],
    });
    expect(rep.status).toBe("invalid");
    expect(rep.event_mismatch).toBe(true);
  });

  it("rejeita categoria duplicada na mesma cédula", () => {
    const rep = matchBallot(event(), {
      schema_version: 1,
      kind: "ballot",
      event_id: "mini-awards",
      votes: [
        { category_id: "game-of-the-year", nominee_id: "hades-ii" },
        { category_id: "game-of-the-year", nominee_id: "hollow-knight-silksong" },
      ],
    });
    expect(rep.unmatched[0]!.reason).toBe("duplicate_category");
  });
});

describe("applyDeltaBatch", () => {
  const base = (): RoomSnapshot => ({
    code: "ABC234",
    state_version: 5,
    phase: "lobby",
    host_id: "p1",
    players: [{ id: "p1", name: "A", color: "#fff", is_host: true, connected: true, joined_at: 1 }],
    event: event(),
    focus_category_id: null,
    voted: {},
    revealed: {},
    winners: {},
    settings: { has_password: false, max_players: 20 },
    you: { player_id: "p1", votes: {} },
  });

  it("aplica em ordem, ignora duplicado e detecta lacuna", () => {
    const s = base();
    const r1 = applyDeltaBatch(s, {
      v: 6,
      ops: [
        { t: "phase", phase: "category_focus", focus_category_id: "game-of-the-year" },
        { t: "voted", category_id: "game-of-the-year", player_id: "p1", has_vote: true },
      ],
    });
    expect(r1.kind).toBe("applied");
    if (r1.kind !== "applied") return;
    expect(r1.state.voted["game-of-the-year"]).toEqual(["p1"]);
    expect(s.state_version).toBe(5); // imutável
    expect(applyDeltaBatch(r1.state, { v: 6, ops: [] }).kind).toBe("duplicate");
    expect(applyDeltaBatch(r1.state, { v: 9, ops: [] })).toEqual({ kind: "gap", expected: 7, got: 9 });
  });

  it("calcula placar a partir de revelações e vencedores", () => {
    const s = base();
    s.players.push({ id: "p2", name: "B", color: "#000", is_host: false, connected: true, joined_at: 2 });
    s.revealed = { "game-of-the-year": { p1: "hades-ii", p2: "hollow-knight-silksong" } };
    s.winners = { "game-of-the-year": "hollow-knight-silksong" };
    expect(computeScores(s)[0]).toEqual({ player_id: "p2", correct: 1, judged: 1 });
  });
});
