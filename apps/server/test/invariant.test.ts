import { describe, expect, it } from "vitest";
import { applyDeltaBatch, type DeltaOp, type RoomSnapshot } from "@salas/shared";
import { Room, type Result } from "../src/domain/room.js";
import { eventA, eventB, normalize, rng, seqIds } from "./fixtures.js";

/**
 * Teste de propriedade: aplicar (com applyDeltaBatch do shared) todos os batches
 * emitidos sobre o snapshot inicial de cada cliente deve resultar no mesmo estado
 * que um snapshotFor novo (ignorando you.votes e ordem de players/voted).
 */
const TIMINGS = { playerGraceMs: 600_000, hostGraceMs: 60_000, roomIdleTtlMs: 900_000 };
const NAMES = ["Ana", "ana", "Bruno", "Ção", "cao", "Duda", "Eve", "Fê", "Gui", "Hugo", "Íris", "João"];

function run(seed: number, steps: number) {
  const R = rng(seed);
  let now = 1000;
  const newRoom = () => new Room({ code: "ABCDEF", event: eventA, createdAt: now, maxPlayers: 8, ids: seqIds() });
  let room = newRoom();
  /** Clientes conectados ouvindo deltas: playerId -> estado reduzido. */
  const clients = new Map<string, RoomSnapshot>();
  let stats = { batches: 0, ops: 0, errors: 0 };

  const playerIds = () => [...room.players.keys()];
  const connectedIds = () => [...room.players.values()].filter((p) => p.connected).map((p) => p.id);
  const anyPlayer = () => (room.players.size ? R.pick(playerIds()) : "ghost");
  const actor = () => (R.chance(0.75) ? room.hostId || anyPlayer() : anyPlayer());
  const anyCat = () => (R.chance(0.05) ? "nope" : R.pick(room.event.categories).id);
  const anyNominee = (cat: string) => {
    const c = room.event.categories.find((x) => x.id === cat);
    if (!c || R.chance(0.05)) return "nope";
    return R.pick(c.nominees).id;
  };

  const emit = (ops: DeltaOp[]) => {
    const batch = room.commit(ops);
    if (!batch) return;
    stats.batches++;
    stats.ops += ops.length;
    for (const [pid, st] of clients) {
      const r = applyDeltaBatch(st, batch);
      expect(r.kind, `seed ${seed}: batch v${batch.v} para ${pid}`).toBe("applied");
      if (r.kind === "applied") clients.set(pid, r.state);
    }
  };
  const handle = (r: Result) => {
    if (!r.ok) {
      stats.errors++;
      return false;
    }
    emit(r.ops);
    return true;
  };

  // host inicial
  const first = room.addPlayer("Host", now);
  if (!first.ok) throw new Error();
  clients.set(first.player.id, room.snapshotFor(first.player.id));

  for (let i = 0; i < steps; i++) {
    now += R.int(5000);
    const roll = R.int(17);
    switch (roll) {
      case 0: {
        const r = room.addPlayer(R.pick(NAMES), now);
        if (handle(r) && r.ok) clients.set(r.player.id, room.snapshotFor(r.player.id));
        break;
      }
      case 1: {
        const pid = anyPlayer();
        const r = room.removePlayer(pid, "left");
        clients.delete(pid);
        if (r.ok && r.empty) {
          room = newRoom();
          clients.clear();
          const h = room.addPlayer("Host", now);
          if (h.ok) clients.set(h.player.id, room.snapshotFor(h.player.id));
        } else handle(r);
        break;
      }
      case 2: {
        const pid = anyPlayer();
        clients.delete(pid);
        handle(room.disconnect(pid, now));
        break;
      }
      case 3: {
        const offline = [...room.players.values()].filter((p) => !p.connected);
        if (!offline.length) break;
        const p = R.pick(offline);
        const found = room.playerByToken(p.sessionToken);
        expect(found?.id).toBe(p.id);
        if (handle(room.reconnect(p.id))) clients.set(p.id, room.snapshotFor(p.id));
        break;
      }
      case 4:
      case 5:
      case 6: {
        const cat = anyCat();
        handle(room.castVote(anyPlayer(), cat, R.chance(0.2) ? null : anyNominee(cat)));
        break;
      }
      case 7: {
        const items = Array.from({ length: R.int(5) }, () => {
          const cat = anyCat();
          return { category_id: cat, nominee_id: anyNominee(cat) };
        });
        handle(room.importVotes(anyPlayer(), items));
        break;
      }
      case 8:
        handle(room.focus(actor(), anyCat()));
        break;
      case 9:
      case 10:
        handle(room.reveal(actor(), anyCat()));
        break;
      case 11: {
        const cat = anyCat();
        handle(room.winner(actor(), cat, R.chance(0.15) ? null : anyNominee(cat)));
        break;
      }
      case 12:
        handle(R.chance(0.6) ? room.toLobby(actor()) : room.finish(actor()));
        break;
      case 13:
        handle(room.setEvent(actor(), R.chance(0.5) ? eventA : eventB));
        break;
      case 14: {
        const target = anyPlayer();
        const r = room.kick(actor(), target);
        if (r.ok) clients.delete(target);
        handle(r);
        break;
      }
      case 15:
        handle(room.transferHost(actor(), anyPlayer()));
        break;
      case 16: {
        now += R.pick([30_000, 61_000, 300_000, 700_000]);
        const s = room.sweep(now, TIMINGS);
        for (const rem of s.removed) clients.delete(rem.playerId);
        if (s.destroy) {
          room = newRoom();
          clients.clear();
          const h = room.addPlayer("Host", now);
          if (h.ok) clients.set(h.player.id, room.snapshotFor(h.player.id));
        } else emit(s.ops);
        break;
      }
    }

    // Invariantes
    for (const [pid, st] of clients) {
      expect(room.players.get(pid)?.connected, `seed ${seed} step ${i}: cliente de jogador ausente`).toBe(true);
      expect(normalize(st), `seed ${seed} step ${i} player ${pid}`).toEqual(normalize(room.snapshotFor(pid)));
    }
    expect(room.players.size === 0 || room.players.has(room.hostId)).toBe(true);
    if (room.players.size > 0) {
      const snap = room.snapshotFor(room.hostId);
      for (const ids of Object.values(snap.voted)) for (const id of ids) expect(room.players.has(id)).toBe(true);
    }
  }
  return stats;
}

describe("invariante deltas == snapshot", () => {
  it("vale para sequências longas e aleatórias de ações", () => {
    let total = { batches: 0, ops: 0, errors: 0 };
    for (let seed = 1; seed <= 40; seed++) {
      const s = run(seed, 600);
      total = { batches: total.batches + s.batches, ops: total.ops + s.ops, errors: total.errors + s.errors };
    }
    // Garante que a simulação exercitou bastante coisa.
    expect(total.batches).toBeGreaterThan(5000);
    expect(total.errors).toBeGreaterThan(100);
  });
});
