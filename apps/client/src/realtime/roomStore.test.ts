import { describe, expect, it, beforeEach, vi } from "vitest";
import { parseEvent, type DeltaBatch, type RoomSnapshot } from "@salas/shared";
import { SessionStorage, type KV } from "../lib/storage";
import { createRoomStore } from "./roomStore";
import type { SocketLike } from "./socket";

// ---------------------------------------------------------------------------
// Socket falso: registra emits e permite simular eventos do servidor.
// ---------------------------------------------------------------------------

type Ack = (r: unknown) => void;
type Responder = (payload: unknown, ack: Ack) => void;

class FakeSocket implements SocketLike {
  connected = false;
  handlers = new Map<string, Set<(...a: any[]) => void>>();
  emits: { event: string; payload: unknown; ack: Ack }[] = [];
  responders = new Map<string, Responder>();

  connect() {
    if (this.connected) return;
    this.connected = true;
    this.fire("connect");
  }
  disconnect() {
    this.connected = false;
    this.fire("disconnect", "io client disconnect");
  }
  on(event: string, l: (...a: any[]) => void) {
    if (!this.handlers.has(event)) this.handlers.set(event, new Set());
    this.handlers.get(event)!.add(l);
  }
  off(event: string, l?: (...a: any[]) => void) {
    if (!l) this.handlers.delete(event);
    else this.handlers.get(event)?.delete(l);
  }
  emit(event: string, payload: unknown, ack: Ack) {
    this.emits.push({ event, payload, ack });
    this.responders.get(event)?.(payload, ack);
  }
  fire(event: string, ...args: unknown[]) {
    for (const l of [...(this.handlers.get(event) ?? [])]) l(...args);
  }
  count(event: string) {
    return this.emits.filter((e) => e.event === event).length;
  }
  /** Queda de rede seguida de reconexão automática. */
  drop() {
    this.connected = false;
    this.fire("disconnect", "transport close");
  }
  reconnect() {
    this.connected = true;
    this.fire("connect");
  }
}

class MemoryKV implements KV {
  m = new Map<string, string>();
  getItem(k: string) {
    return this.m.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.m.set(k, v);
  }
  removeItem(k: string) {
    this.m.delete(k);
  }
}

const ev = parseEvent({
  schema_version: 1,
  id: "mini",
  event_version: 1,
  name: "Mini",
  categories: [
    {
      id: "goty",
      name: "Game of the Year",
      order: 0,
      nominees: [
        { id: "a", name: "A" },
        { id: "b", name: "B" },
      ],
    },
  ],
});
if (!ev.ok) throw new Error(ev.errors.join());

function snapshot(version: number, extra: Partial<RoomSnapshot> = {}): RoomSnapshot {
  return {
    code: "ABCDEF",
    state_version: version,
    phase: "lobby",
    host_id: "p1",
    players: [{ id: "p1", name: "Ana", color: "#e6194b", is_host: true, connected: true, joined_at: 1 }],
    event: ev.ok ? ev.value : (undefined as never),
    focus_category_id: null,
    voted: {},
    revealed: {},
    winners: {},
    settings: { has_password: false, max_players: 20 },
    you: { player_id: "p1", votes: {} },
    ...extra,
  };
}

const joinedPlayer = (id: string, name: string) => ({
  t: "player_joined" as const,
  player: { id, name, color: "#3cb44b", is_host: false, connected: true, joined_at: 2 },
});

function setup() {
  const sock = new FakeSocket();
  const kv = new MemoryKV();
  const sessions = new SessionStorage(kv);
  const store = createRoomStore({
    createSocket: () => sock,
    sessions,
    wake: async () => true,
    ackTimeoutMs: 50,
  });
  sock.responders.set("room:join", (_p, ack) => ack({ ok: true, session_token: "tok-1", snapshot: snapshot(5) }));
  return { sock, store, sessions, kv };
}

async function joined() {
  const ctx = setup();
  const r = await ctx.store.joinRoom({ code: "ABCDEF", name: "Ana" });
  expect(r.ok).toBe(true);
  return ctx;
}

const flush = () => new Promise((r) => setTimeout(r, 0));

describe("roomStore", () => {
  beforeEach(() => vi.useRealTimers());

  it("entra na sala, guarda snapshot e persiste a sessão", async () => {
    const { store, sessions } = await joined();
    expect(store.getState().status).toBe("connected");
    expect(store.getState().snapshot?.state_version).toBe(5);
    expect(sessions.get("ABCDEF")?.session_token).toBe("tok-1");
    expect(sessions.lastName()).toBe("Ana");
  });

  it("aplica deltas em ordem", async () => {
    const { sock, store } = await joined();
    sock.fire("room:delta", { v: 6, ops: [joinedPlayer("p2", "Bia")] } satisfies DeltaBatch);
    sock.fire("room:delta", { v: 7, ops: [{ t: "voted", category_id: "goty", player_id: "p2", has_vote: true }] });
    const s = store.getState().snapshot!;
    expect(s.state_version).toBe(7);
    expect(s.players.map((p) => p.id)).toEqual(["p1", "p2"]);
    expect(s.voted.goty).toEqual(["p2"]);
    expect(sock.count("room:resync")).toBe(0);
  });

  it("ignora deltas duplicados", async () => {
    const { sock, store } = await joined();
    sock.fire("room:delta", { v: 6, ops: [joinedPlayer("p2", "Bia")] });
    const after6 = store.getState().snapshot;
    sock.fire("room:delta", { v: 6, ops: [joinedPlayer("p3", "Caio")] });
    sock.fire("room:delta", { v: 4, ops: [joinedPlayer("p4", "Duda")] });
    expect(store.getState().snapshot).toBe(after6);
    expect(store.getState().snapshot!.players).toHaveLength(2);
    expect(sock.count("room:resync")).toBe(0);
  });

  it("dispara exatamente um resync numa lacuna e substitui o estado", async () => {
    const { sock, store } = await joined();
    let resolveResync: Ack | null = null;
    sock.responders.set("room:resync", (_p, ack) => {
      resolveResync = ack;
    });
    // v=8 com local=5 -> lacuna; deltas seguintes chegam com o resync em voo.
    sock.fire("room:delta", { v: 8, ops: [joinedPlayer("p8", "Oito")] });
    sock.fire("room:delta", { v: 9, ops: [joinedPlayer("p9", "Nove")] });
    sock.fire("room:delta", { v: 11, ops: [] });
    expect(sock.count("room:resync")).toBe(1);

    // Servidor responde com snapshot na versão 8 (já contém p8).
    const players = [
      ...snapshot(8).players,
      { id: "p8", name: "Oito", color: "#fff", is_host: false, connected: true, joined_at: 3 },
    ];
    resolveResync!({ ok: true, snapshot: snapshot(8, { players }) });
    await flush();
    // v=9 é reaplicado do buffer; v=11 cria nova lacuna -> segundo resync só depois do primeiro.
    const s = store.getState().snapshot!;
    expect(s.state_version).toBe(9);
    expect(s.players.map((p) => p.id)).toEqual(["p1", "p8", "p9"]);
    expect(sock.count("room:resync")).toBe(2);
  });

  it("não aplica deltas antes do snapshot de entrada e os reaplica depois", async () => {
    const { sock, store } = setup();
    sock.responders.set("room:join", (_p, ack) => {
      // delta chega antes do ack do join
      sock.fire("room:delta", { v: 6, ops: [joinedPlayer("p2", "Bia")] });
      ack({ ok: true, session_token: "t", snapshot: snapshot(5) });
    });
    await store.joinRoom({ code: "ABCDEF", name: "Ana" });
    expect(store.getState().snapshot!.state_version).toBe(6);
    expect(sock.count("room:resync")).toBe(0);
  });

  it("reemite room:join com session_token após reconexão", async () => {
    const { sock, store } = await joined();
    sock.drop();
    expect(store.getState().status).toBe("reconnecting");
    sock.responders.set("room:join", (_p, ack) => ack({ ok: true, session_token: "tok-2", snapshot: snapshot(20) }));
    sock.reconnect();
    await flush();
    const lastJoin = sock.emits.filter((e) => e.event === "room:join").at(-1)!;
    expect(lastJoin.payload).toMatchObject({ code: "ABCDEF", name: "Ana", session_token: "tok-1" });
    expect(store.getState().status).toBe("connected");
    expect(store.getState().snapshot!.state_version).toBe(20);
    expect(store.getState().session!.session_token).toBe("tok-2");
  });

  it("room:kicked sai da sala, avisa e mantém o token (reentrada fica bloqueada)", async () => {
    const { sock, store, sessions } = await joined();
    sock.fire("room:kicked", {});
    expect(store.getState().snapshot).toBeNull();
    expect(store.getState().notice?.kind).toBe("kicked");
    expect(sessions.get("ABCDEF")?.session_token).toBeTruthy();
  });

  it("call retorna 'timeout' quando o servidor não responde", async () => {
    const { store } = await joined();
    const r = await store.call("host:lobby", {});
    expect(r).toEqual({ ok: false, error: "timeout" });
  });

  it("vote:cast atualiza meus votos privados pelo ack", async () => {
    const { sock, store } = await joined();
    sock.responders.set("vote:cast", (_p, ack) => ack({ ok: true, votes: { goty: "a" } }));
    await store.castVote("goty", "a");
    expect(store.getState().snapshot!.you.votes).toEqual({ goty: "a" });
  });
});
