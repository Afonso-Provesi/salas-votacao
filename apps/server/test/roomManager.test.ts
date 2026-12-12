import { describe, expect, it } from "vitest";
import { ROOM_CODE_REGEX, type DeltaBatch } from "@salas/shared";
import { RoomManager, randomRoomCode } from "../src/domain/roomManager.js";
import { eventA } from "./fixtures.js";

function setup(over: Partial<ConstructorParameters<typeof RoomManager>[0]> = {}) {
  let t = 1_000_000;
  const clock = { now: () => t, advance: (ms: number) => (t += ms) };
  const mgr = new RoomManager({
    maxRooms: 3,
    playerGraceMs: 10_000,
    hostGraceMs: 2_000,
    roomIdleTtlMs: 5_000,
    now: clock.now,
    ...over,
  });
  const batches: DeltaBatch[] = [];
  const destroyed: string[] = [];
  const removed: string[] = [];
  mgr.hooks = {
    onBatch: (_r, b) => batches.push(b),
    onRoomDestroyed: (r, reason) => destroyed.push(`${r.code}:${reason}`),
    onPlayersRemoved: (_r, list) => removed.push(...list.map((x) => `${x.playerId}:${x.reason}`)),
  };
  return { mgr, clock, batches, destroyed, removed };
}

describe("RoomManager", () => {
  it("gera códigos válidos sem colisão e respeita MAX_ROOMS", () => {
    expect(ROOM_CODE_REGEX.test(randomRoomCode())).toBe(true);
    const codes = ["AAAAAA", "AAAAAA", "BBBBBB", "CCCCCC"];
    const { mgr } = setup({ generateCode: () => codes.shift() ?? "ZZZZZZ" });
    const a = mgr.create({ hostName: "h", event: eventA });
    const b = mgr.create({ hostName: "h", event: eventA });
    const c = mgr.create({ hostName: "h", event: eventA });
    expect(a.ok && b.ok && c.ok).toBe(true);
    expect([...mgr.rooms.keys()]).toEqual(["AAAAAA", "BBBBBB", "CCCCCC"]);
    expect(mgr.create({ hostName: "h", event: eventA })).toMatchObject({ ok: false, error: "server_full" });
  });

  it("criador recebe snapshot versão 0 como host; max_players é limitado", () => {
    const { mgr } = setup();
    const r = mgr.create({ hostName: "Host", event: eventA, maxPlayers: 999 });
    if (!r.ok) throw new Error();
    const s = r.room.snapshotFor(r.player.id);
    expect(s).toMatchObject({ state_version: 0, phase: "lobby", host_id: r.player.id, settings: { max_players: 50 } });
  });

  it("grace do jogador: removido como timeout após PLAYER_GRACE_MS", () => {
    const { mgr, clock, batches, removed } = setup({ roomIdleTtlMs: 60_000 });
    const r = mgr.create({ hostName: "h", event: eventA });
    if (!r.ok) throw new Error();
    const b = r.room.addPlayer("b", clock.now());
    if (!b.ok) throw new Error();
    r.room.disconnect(b.player.id, clock.now());
    clock.advance(9_999);
    mgr.sweep();
    expect(r.room.players.has(b.player.id)).toBe(true);
    clock.advance(2);
    mgr.sweep();
    expect(r.room.players.has(b.player.id)).toBe(false);
    expect(removed).toEqual([`${b.player.id}:timeout`]);
    expect(batches.at(-1)!.ops).toEqual([{ t: "player_left", player_id: b.player.id, reason: "timeout" }]);
  });

  it("host ausente por HOST_GRACE_MS perde a liderança para o conectado mais antigo", () => {
    const { mgr, clock, batches } = setup();
    const r = mgr.create({ hostName: "h", event: eventA });
    if (!r.ok) throw new Error();
    clock.advance(10);
    const b = r.room.addPlayer("b", clock.now());
    clock.advance(10);
    const c = r.room.addPlayer("c", clock.now());
    if (!b.ok || !c.ok) throw new Error();
    r.room.disconnect(r.player.id, clock.now());
    clock.advance(1_000);
    mgr.sweep();
    expect(r.room.hostId).toBe(r.player.id);
    clock.advance(1_500);
    mgr.sweep();
    expect(r.room.hostId).toBe(b.player.id);
    expect(batches.at(-1)!.ops).toEqual([{ t: "host_changed", host_id: b.player.id }]);
    expect(r.room.players.has(r.player.id)).toBe(true); // continua na sala
  });

  it("host ausente sem ninguém conectado mantém host; sala é destruída após TTL", () => {
    const { mgr, clock, destroyed } = setup();
    const r = mgr.create({ hostName: "h", event: eventA });
    if (!r.ok) throw new Error();
    r.room.disconnect(r.player.id, clock.now());
    clock.advance(4_000);
    mgr.sweep();
    expect(r.room.hostId).toBe(r.player.id);
    expect(mgr.size).toBe(1);
    clock.advance(1_500);
    mgr.sweep();
    expect(mgr.size).toBe(0);
    expect(destroyed).toEqual([`${r.room.code}:idle_timeout`]);
  });

  it("sala sem jogadores após timeouts é destruída como empty", () => {
    const { mgr, clock, destroyed } = setup({ playerGraceMs: 1_000, roomIdleTtlMs: 100_000 });
    const r = mgr.create({ hostName: "h", event: eventA });
    if (!r.ok) throw new Error();
    r.room.disconnect(r.player.id, clock.now());
    clock.advance(1_001);
    mgr.sweep();
    expect(destroyed).toEqual([`${r.room.code}:empty`]);
  });
});
