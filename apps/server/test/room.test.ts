import { describe, expect, it } from "vitest";
import { PLAYER_COLORS } from "@salas/shared";
import { eventA, eventB, makeRoom } from "./fixtures.js";
import type { Room } from "../src/domain/room.js";

function join(room: Room, name: string, now = 1) {
  const r = room.addPlayer(name, now);
  if (!r.ok) throw new Error(r.error);
  return r.player;
}

describe("Room: entrada", () => {
  it("primeiro jogador vira host; cores e nomes únicos", () => {
    const room = makeRoom();
    const a = join(room, "Ana");
    const b = join(room, "  ána  ");
    const c = join(room, "ANA");
    expect(room.hostId).toBe(a.id);
    expect(b.name).toBe("ána 2");
    expect(c.name).toBe("ANA 3");
    expect([a.color, b.color, c.color]).toEqual(PLAYER_COLORS.slice(0, 3));
    expect(a.id).not.toBe(a.sessionToken);
  });

  it("sufixo respeita 24 caracteres", () => {
    const room = makeRoom();
    join(room, "x".repeat(24));
    const p = join(room, "X".repeat(24));
    expect(p.name.length).toBeLessThanOrEqual(24);
    expect(p.name.endsWith(" 2")).toBe(true);
  });

  it("rejeita nome vazio/grande e sala cheia", () => {
    const room = makeRoom(eventA, 2);
    expect(room.addPlayer("\u0000  ", 1)).toMatchObject({ ok: false, error: "bad_request" });
    expect(room.addPlayer("y".repeat(25), 1)).toMatchObject({ ok: false, error: "bad_request" });
    join(room, "a");
    join(room, "b");
    expect(room.addPlayer("c", 1)).toMatchObject({ ok: false, error: "room_full" });
  });

  it("reconexão preserva votos e só emite player_updated se mudou", () => {
    const room = makeRoom();
    const a = join(room, "a");
    room.castVote(a.id, "goty", "alpha");
    expect(room.disconnect(a.id, 5)).toMatchObject({ ok: true, ops: [{ t: "player_updated" }] });
    expect(room.playerByToken(a.sessionToken)?.id).toBe(a.id);
    const r = room.reconnect(a.id);
    expect(r).toMatchObject({ ok: true, ops: [{ t: "player_updated", player: { connected: true } }] });
    expect(room.reconnect(a.id)).toMatchObject({ ok: true, ops: [] });
    expect(room.votesOf(a.id)).toEqual({ goty: "alpha" });
  });
});

describe("Room: votos", () => {
  it("delta público só quando muda votou/não votou", () => {
    const room = makeRoom();
    const a = join(room, "a");
    expect(room.castVote(a.id, "goty", "alpha")).toMatchObject({
      ok: true,
      ops: [{ t: "voted", has_vote: true }],
      votes: { goty: "alpha" },
    });
    expect(room.castVote(a.id, "goty", "beta")).toMatchObject({ ok: true, ops: [], votes: { goty: "beta" } });
    expect(room.castVote(a.id, "goty", null)).toMatchObject({ ok: true, ops: [{ has_vote: false }], votes: {} });
    expect(room.castVote(a.id, "goty", null)).toMatchObject({ ok: true, ops: [] });
    expect(room.commit([])).toBeNull();
  });

  it("valida categoria, indicado, travamento e fase", () => {
    const room = makeRoom();
    const a = join(room, "a");
    expect(room.castVote(a.id, "nope", "alpha")).toMatchObject({ ok: false, error: "invalid_vote" });
    expect(room.castVote(a.id, "score", "beta")).toMatchObject({ ok: false, error: "invalid_vote" });
    expect(room.castVote("ghost", "goty", "alpha")).toMatchObject({ ok: false, error: "not_in_room" });
    room.focus(a.id, "goty");
    room.reveal(a.id, "goty");
    expect(room.castVote(a.id, "goty", "alpha")).toMatchObject({ ok: false, error: "category_locked" });
    room.finish(a.id);
    expect(room.castVote(a.id, "indie", "eta")).toMatchObject({ ok: false, error: "invalid_phase" });
  });

  it("import aplica em lote com um op por categoria alterada", () => {
    const room = makeRoom();
    const a = join(room, "a");
    room.castVote(a.id, "goty", "alpha");
    const r = room.importVotes(a.id, [
      { category_id: "goty", nominee_id: "beta" },
      { category_id: "score", nominee_id: "delta" },
      { category_id: "score", nominee_id: "alpha" },
      { category_id: "indie", nominee_id: "nope" },
    ]);
    expect(r).toMatchObject({
      ok: true,
      applied: 3,
      rejected: [{ category_id: "indie", reason: "invalid_vote" }],
      votes: { goty: "beta", score: "alpha" },
      ops: [{ t: "voted", category_id: "score", has_vote: true }],
    });
  });
});

describe("Room: host", () => {
  it("exige host", () => {
    const room = makeRoom();
    join(room, "h");
    const b = join(room, "b");
    for (const r of [
      room.focus(b.id, "goty"),
      room.reveal(b.id, "goty"),
      room.toLobby(b.id),
      room.finish(b.id),
      room.kick(b.id, "p1"),
      room.transferHost(b.id, b.id),
      room.setEvent(b.id, eventB),
    ]) {
      expect(r).toMatchObject({ ok: false, error: "not_host" });
    }
  });

  it("fluxo focus -> reveal -> winner, navegação não linear e idempotência", () => {
    const room = makeRoom();
    const h = join(room, "h");
    const b = join(room, "b");
    room.castVote(h.id, "goty", "alpha");
    room.castVote(b.id, "goty", "beta");
    expect(room.reveal(h.id, "goty")).toMatchObject({ ok: false, error: "invalid_phase" }); // lobby
    expect(room.winner(h.id, "goty", "alpha")).toMatchObject({ ok: false, error: "invalid_phase" });
    expect(room.focus(h.id, "score")).toMatchObject({ ok: true, ops: [{ t: "phase", phase: "category_focus" }] });
    const rev = room.reveal(h.id, "goty");
    expect(rev).toMatchObject({
      ok: true,
      ops: [
        { t: "revealed", category_id: "goty", votes: { [h.id]: "alpha", [b.id]: "beta" } },
        { t: "phase", phase: "reveal_votes", focus_category_id: "goty" },
      ],
    });
    expect(room.reveal(h.id, "goty")).toMatchObject({ ok: true, ops: [] });
    room.focus(h.id, "indie");
    expect(room.reveal(h.id, "goty")).toMatchObject({ ok: true, ops: [{ t: "phase" }] });
    expect(room.winner(h.id, "goty", "zeta")).toMatchObject({ ok: false, error: "invalid_vote" });
    expect(room.winner(h.id, "goty", "beta")).toMatchObject({
      ok: true,
      ops: [{ t: "winner", nominee_id: "beta" }, { t: "phase", phase: "winner_selected" }],
    });
    expect(room.winner(h.id, "goty", null)).toMatchObject({ ok: true, ops: [{ t: "winner", nominee_id: null }] });
    expect(room.focus(h.id, "goty")).toMatchObject({ ok: true }); // pode focar revelada
  });

  it("finish revela categorias com votos; lobby reabre; set_event só no lobby", () => {
    const room = makeRoom();
    const h = join(room, "h");
    room.castVote(h.id, "score", "delta");
    room.focus(h.id, "goty");
    expect(room.setEvent(h.id, eventB)).toMatchObject({ ok: false, error: "invalid_phase" });
    const f = room.finish(h.id);
    expect(f).toMatchObject({
      ok: true,
      ops: [{ t: "revealed", category_id: "score" }, { t: "phase", phase: "finished", focus_category_id: null }],
    });
    expect(room.focus(h.id, "goty")).toMatchObject({ ok: false, error: "invalid_phase" });
    expect(room.toLobby(h.id)).toMatchObject({ ok: true, ops: [{ t: "phase", phase: "lobby" }] });
    expect(room.setEvent(h.id, eventB)).toMatchObject({ ok: true, ops: [{ t: "event_changed" }] });
    expect(room.revealed.size).toBe(0);
    expect(room.votes.size).toBe(0);
  });

  it("kick bane o token e descarta votos não revelados; transfer", () => {
    const room = makeRoom();
    const h = join(room, "h");
    const b = join(room, "b");
    room.castVote(b.id, "goty", "alpha");
    expect(room.kick(h.id, h.id)).toMatchObject({ ok: false, error: "bad_request" });
    expect(room.kick(h.id, b.id)).toMatchObject({ ok: true, ops: [{ t: "player_left", reason: "kicked" }] });
    expect(room.isBanned(b.sessionToken)).toBe(true);
    expect(room.playerByToken(b.sessionToken)).toBeUndefined();
    expect(room.snapshotFor(h.id).voted).toEqual({});
    const c = join(room, "c");
    expect(room.transferHost(h.id, c.id)).toMatchObject({ ok: true, ops: [{ t: "host_changed", host_id: c.id }] });
    expect(room.transferHost(h.id, c.id)).toMatchObject({ ok: false, error: "not_host" });
  });

  it("saída do host transfere para o conectado mais antigo; votos revelados permanecem", () => {
    const room = makeRoom();
    const h = join(room, "h", 1);
    const b = join(room, "b", 2);
    const c = join(room, "c", 3);
    room.castVote(h.id, "goty", "alpha");
    room.focus(h.id, "goty");
    room.reveal(h.id, "goty");
    room.disconnect(b.id, 10);
    const r = room.removePlayer(h.id, "left");
    expect(r).toMatchObject({ ok: true, empty: false, ops: [{ t: "player_left" }, { t: "host_changed", host_id: c.id }] });
    expect(room.snapshotFor(c.id).revealed.goty).toEqual({ [h.id]: "alpha" });
  });
});
