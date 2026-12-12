import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { io as ioClient, type Socket } from "socket.io-client";
import {
  applyDeltaBatch,
  type Ack,
  type ClientToServerEvents,
  type DeltaBatch,
  type JoinedAck,
  type RoomSnapshot,
  type ServerToClientEvents,
} from "@salas/shared";
import { createApp, type App } from "../src/app.js";
import { createCatalog } from "../src/catalog.js";
import { loadConfig } from "../src/config.js";
import { configureLogger } from "../src/logger.js";
import { eventA, normalize, rawEventB } from "./fixtures.js";

configureLogger({ silent: true });

type CSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

class TestClient {
  socket: CSocket;
  state: RoomSnapshot | null = null;
  versions: number[] = [];
  gaps = 0;
  kicked = false;
  closed: string[] = [];

  constructor(port: number) {
    this.socket = ioClient(`http://127.0.0.1:${port}`, {
      transports: ["websocket"],
      forceNew: true,
      reconnection: false,
    }) as CSocket;
    this.socket.on("room:delta", (b: DeltaBatch) => {
      this.versions.push(b.v);
      if (!this.state) return;
      const r = applyDeltaBatch(this.state, b);
      if (r.kind === "applied") this.state = r.state;
      if (r.kind === "gap") this.gaps++;
    });
    this.socket.on("room:kicked", () => (this.kicked = true));
    this.socket.on("room:closed", (p) => this.closed.push(p.reason));
  }

  connected(): Promise<void> {
    return new Promise((res, rej) => {
      if (this.socket.connected) return res();
      this.socket.once("connect", () => res());
      this.socket.once("connect_error", rej);
    });
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  call<T = Record<string, never>>(event: string, payload?: unknown): Promise<Ack<T>> {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return (this.socket as any).timeout(5000).emitWithAck(event, payload);
  }

  async enter(event: "room:create" | "room:join", payload: unknown): Promise<Ack<JoinedAck>> {
    const r = await this.call<JoinedAck>(event, payload);
    if (r.ok) this.state = r.snapshot;
    return r;
  }

  async resync(): Promise<RoomSnapshot> {
    const r = await this.call<{ snapshot: RoomSnapshot }>("room:resync", {});
    if (!r.ok) throw new Error(r.error);
    return r.snapshot;
  }

  close() {
    this.socket.close();
  }
}

async function waitFor(pred: () => boolean, ms = 3000): Promise<void> {
  const start = Date.now();
  while (!pred()) {
    if (Date.now() - start > ms) throw new Error("timeout esperando condição");
    await new Promise((r) => setTimeout(r, 10));
  }
}

let app: App;
let port: number;
const clients: TestClient[] = [];

async function client(): Promise<TestClient> {
  const c = new TestClient(port);
  clients.push(c);
  await c.connected();
  return c;
}

beforeEach(async () => {
  const config = { ...loadConfig({ NODE_ENV: "test", CLIENT_ORIGIN: "http://allowed.test" }), port: 0 };
  app = createApp({ config, catalog: createCatalog([{ ...eventA, official: true }]), autoSweep: false });
  port = await app.listen(0, "127.0.0.1");
});

afterEach(async () => {
  for (const c of clients.splice(0)) c.close();
  await app.close();
});

async function expectConsistent(...cs: TestClient[]) {
  for (const c of cs) {
    const fresh = await c.resync();
    expect(c.gaps).toBe(0);
    expect(normalize(c.state!)).toEqual(normalize(fresh));
  }
}

function sequential(versions: number[]) {
  for (let i = 1; i < versions.length; i++) expect(versions[i]).toBe(versions[i - 1]! + 1);
}

describe("HTTP", () => {
  it("health, catálogo e cabeçalhos", async () => {
    const h = await fetch(`http://127.0.0.1:${port}/health`);
    expect(h.status).toBe(200);
    expect(h.headers.get("x-content-type-options")).toBe("nosniff");
    expect(await h.json()).toMatchObject({ ok: true, rooms: 0 });

    const list = await fetch(`http://127.0.0.1:${port}/api/catalog`, { headers: { Origin: "http://allowed.test" } });
    expect(list.headers.get("access-control-allow-origin")).toBe("http://allowed.test");
    expect(list.headers.get("cache-control")).toMatch(/public/);
    expect(await list.json()).toEqual([expect.objectContaining({ id: "fixture-awards", official: true })]);

    const evil = await fetch(`http://127.0.0.1:${port}/api/catalog`, { headers: { Origin: "http://evil.test" } });
    expect(evil.headers.get("access-control-allow-origin")).toBeNull();

    const one = await fetch(`http://127.0.0.1:${port}/api/catalog/fixture-awards`);
    expect(((await one.json()) as { categories: unknown[] }).categories).toHaveLength(3);
    const missing = await fetch(`http://127.0.0.1:${port}/api/catalog/nope`);
    expect(missing.status).toBe(404);
    expect(await missing.json()).toEqual({ error: "catalog_not_found" });
    expect((await fetch(`http://127.0.0.1:${port}/x`, { method: "POST" })).status).toBe(405);
  });
});

describe("Socket.IO", () => {
  it("fluxo completo: senha, votos, focus/reveal/winner, deltas sequenciais = resync", async () => {
    const [a, b, c] = [await client(), await client(), await client()];
    const created = await a.enter("room:create", {
      name: "Host",
      password: "pw123",
      event: { catalog_id: "fixture-awards" },
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const code = created.snapshot.code;
    expect(created.snapshot.settings.has_password).toBe(true);
    expect(created.session_token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(created.session_token).not.toBe(created.snapshot.you.player_id);

    expect(await b.enter("room:join", { code, name: "B", password: "nope" })).toMatchObject({
      ok: false,
      error: "wrong_password",
    });
    expect(await b.enter("room:join", { code: "ZZZZZZ", name: "B" })).toMatchObject({ ok: false, error: "room_not_found" });
    const jb = await b.enter("room:join", { code: code.toLowerCase(), name: "Bea", password: "pw123" });
    expect(jb.ok).toBe(true);
    const jc = await c.enter("room:join", { code, name: "bea", password: "pw123" });
    expect(jc).toMatchObject({ ok: true, snapshot: { players: expect.any(Array) } });
    if (!jb.ok || !jc.ok) return;
    expect(jc.snapshot.players.map((p) => p.name)).toEqual(["Host", "Bea", "bea 2"]);
    // tokens nunca vazam no snapshot
    expect(JSON.stringify(jc.snapshot)).not.toContain(jb.session_token);

    const vb = await b.call<{ votes: Record<string, string> }>("vote:cast", { category_id: "goty", nominee_id: "alpha" });
    expect(vb).toEqual({ ok: true, votes: { goty: "alpha" } });
    await b.call("vote:cast", { category_id: "goty", nominee_id: "beta" }); // troca: sem delta público
    await c.call("vote:cast", { category_id: "goty", nominee_id: "gamma" });
    const imp = await a.call("vote:import", {
      votes: [
        { category_id: "goty", nominee_id: "beta" },
        { category_id: "indie", nominee_id: "bogus" },
      ],
    });
    expect(imp).toMatchObject({ ok: true, applied: 1, rejected: [{ reason: "invalid_vote" }] });

    expect(await b.call("host:focus", { category_id: "goty" })).toMatchObject({ ok: false, error: "not_host" });
    expect(await a.call("host:focus", { category_id: "goty" })).toEqual({ ok: true });
    expect(await a.call("host:reveal", { category_id: "goty" })).toEqual({ ok: true });
    expect(await b.call("vote:cast", { category_id: "goty", nominee_id: "alpha" })).toMatchObject({
      ok: false,
      error: "category_locked",
    });
    expect(await a.call("host:winner", { category_id: "goty", nominee_id: "beta" })).toEqual({ ok: true });

    await waitFor(() => c.state?.phase === "winner_selected" && b.state?.phase === "winner_selected");
    expect(c.state!.revealed.goty).toEqual({
      [created.snapshot.you.player_id]: "beta",
      [jb.snapshot.you.player_id]: "beta",
      [jc.snapshot.you.player_id]: "gamma",
    });
    expect(c.state!.winners).toEqual({ goty: "beta" });
    for (const x of [a, b, c]) sequential(x.versions);
    // A viu todas as versões desde 1 (joins de B e C, votos, focus, reveal, winner)
    expect(a.versions[0]).toBe(1);
    expect(a.versions.at(-1)).toBe(app.manager.get(code)!.stateVersion);
    await expectConsistent(a, b, c);

    expect(await a.call("host:finish", {})).toEqual({ ok: true });
    await waitFor(() => b.state?.phase === "finished");
    await expectConsistent(a, b, c);
  });

  it("reconexão com session_token preserva votos e ignora o nome; último socket vence", async () => {
    const a = await client();
    const b = await client();
    const cr = await a.enter("room:create", { name: "Host", event: { catalog_id: "fixture-awards" } });
    if (!cr.ok) throw new Error();
    const code = cr.snapshot.code;
    const jb = await b.enter("room:join", { code, name: "Bob" });
    if (!jb.ok) throw new Error();
    await b.call("vote:cast", { category_id: "score", nominee_id: "delta" });
    const bid = jb.snapshot.you.player_id;

    b.close();
    await waitFor(() => a.state!.players.find((p) => p.id === bid)?.connected === false);

    const b2 = await client();
    const r = await b2.enter("room:join", { code, name: "Outro Nome", session_token: jb.session_token });
    expect(r).toMatchObject({ ok: true, session_token: jb.session_token });
    if (!r.ok) return;
    expect(r.snapshot.you).toEqual({ player_id: bid, votes: { score: "delta" } });
    expect(r.snapshot.players.find((p) => p.id === bid)).toMatchObject({ name: "Bob", connected: true });
    await waitFor(() => a.state!.players.find((p) => p.id === bid)?.connected === true);

    // Outra aba com o mesmo token: a antiga é desconectada.
    const b3 = await client();
    const r3 = await b3.enter("room:join", { code, name: "x", session_token: jb.session_token });
    expect(r3.ok).toBe(true);
    await waitFor(() => !b2.socket.connected);
    expect(app.manager.get(code)!.players.size).toBe(2);
    await b3.call("vote:cast", { category_id: "goty", nominee_id: "alpha" });
    await waitFor(() => (a.state!.voted.goty ?? []).includes(bid));
    expect(a.state!.players.find((p) => p.id === bid)?.connected).toBe(true);
    sequential(a.versions);
    await expectConsistent(a, b3);
  });

  it("kick: alvo recebe room:kicked e não consegue reentrar com o mesmo token", async () => {
    const a = await client();
    const b = await client();
    const cr = await a.enter("room:create", { name: "Host", event: { catalog_id: "fixture-awards" } });
    if (!cr.ok) throw new Error();
    const code = cr.snapshot.code;
    const jb = await b.enter("room:join", { code, name: "Chato" });
    if (!jb.ok) throw new Error();
    await b.call("vote:cast", { category_id: "goty", nominee_id: "alpha" });
    expect(await a.call("host:kick", { player_id: cr.snapshot.you.player_id })).toMatchObject({ ok: false });
    expect(await a.call("host:kick", { player_id: jb.snapshot.you.player_id })).toEqual({ ok: true });
    await waitFor(() => b.kicked && !b.socket.connected);
    await waitFor(() => a.state!.players.length === 1);
    expect(a.state!.voted.goty ?? []).toEqual([]);

    const b2 = await client();
    expect(await b2.enter("room:join", { code, name: "Chato", session_token: jb.session_token })).toMatchObject({
      ok: false,
      error: "banned",
    });
    await expectConsistent(a);
  });

  it("transferência de host e saída voluntária", async () => {
    const a = await client();
    const b = await client();
    const cr = await a.enter("room:create", { name: "Host", event: { catalog_id: "fixture-awards" } });
    if (!cr.ok) throw new Error();
    const jb = await b.enter("room:join", { code: cr.snapshot.code, name: "B" });
    if (!jb.ok) throw new Error();
    expect(await a.call("host:transfer", { player_id: jb.snapshot.you.player_id })).toEqual({ ok: true });
    await waitFor(() => a.state!.host_id === jb.snapshot.you.player_id);
    expect(await a.call("host:lobby", {})).toMatchObject({ ok: false, error: "not_host" });
    expect(await b.call("host:focus", { category_id: "indie" })).toEqual({ ok: true });
    expect(await b.call("room:leave", {})).toEqual({ ok: true });
    await waitFor(() => a.state!.host_id === cr.snapshot.you.player_id && a.state!.players.length === 1);
    expect(await b.call("room:resync", {})).toMatchObject({ ok: false, error: "not_in_room" });
    await expectConsistent(a);
    expect(await a.call("room:leave", {})).toEqual({ ok: true });
    expect(app.manager.size).toBe(0);
  });

  it("payloads inválidos => bad_request; ack ausente não derruba; evento custom", async () => {
    const a = await client();
    expect(await a.call("vote:cast", { category_id: "goty", nominee_id: "alpha" })).toMatchObject({
      ok: false,
      error: "not_in_room",
    });
    expect(await a.call("room:create", { name: "H", event: { catalog_id: 5 } })).toMatchObject({
      ok: false,
      error: "bad_request",
    });
    expect(await a.call("room:create", "lixo")).toMatchObject({ ok: false, error: "bad_request" });
    expect(await a.call("room:create", { name: "H", event: { catalog_id: "nope" } })).toMatchObject({
      ok: false,
      error: "catalog_not_found",
    });
    const bad = await a.call("room:create", { name: "H", event: { custom: { schema_version: 1, id: "X!" } } });
    expect(bad).toMatchObject({ ok: false, error: "event_invalid", details: expect.any(Array) });

    const raw = a.socket as unknown as { emit(ev: string, ...args: unknown[]): void };
    raw.emit("vote:cast", { foo: 1 }); // sem ack
    raw.emit("room:resync"); // sem payload nem ack

    const cr = await a.enter("room:create", { name: "H", event: { custom: rawEventB } });
    expect(cr).toMatchObject({ ok: true, snapshot: { event: { id: "fixture-b", official: false } } });
    expect(await a.call("vote:cast", { category_id: "x", nominee_id: 123 })).toMatchObject({
      ok: false,
      error: "bad_request",
    });
    expect(await a.call("host:set_event", { event: { catalog_id: "fixture-awards" } })).toEqual({ ok: true });
    await waitFor(() => a.state!.event.id === "fixture-awards");
    await expectConsistent(a);
  });

  it("handshake de origem não permitida é rejeitado", async () => {
    const evil = ioClient(`http://127.0.0.1:${port}`, {
      transports: ["websocket"],
      forceNew: true,
      reconnection: false,
      extraHeaders: { Origin: "http://evil.test" },
    });
    await new Promise<void>((resolve) => evil.once("connect_error", () => resolve()));
    expect(evil.connected).toBe(false);
    evil.close();
    const ok = ioClient(`http://127.0.0.1:${port}`, {
      transports: ["websocket"],
      forceNew: true,
      reconnection: false,
      extraHeaders: { Origin: "http://allowed.test" },
    });
    await new Promise<void>((resolve) => ok.once("connect", () => resolve()));
    ok.close();
  });

  it("rate limit de criação por IP", async () => {
    const a = await client();
    const results = [];
    for (let i = 0; i < 6; i++) {
      results.push((await a.call("room:create", { name: "H", event: { catalog_id: "fixture-awards" } })).ok);
    }
    expect(results).toEqual([true, true, true, true, true, false]);
    // uma sala por socket: as anteriores foram destruídas ao sair
    expect(app.manager.size).toBe(1);
  });

  it("encerramento avisa as salas com room:closed", async () => {
    const a = await client();
    await a.enter("room:create", { name: "H", event: { catalog_id: "fixture-awards" } });
    await app.close("server_restart");
    await waitFor(() => a.closed.includes("server_restart"));
  });

  it("varredura com relógio real remove host ausente e destrói sala", async () => {
    const a = await client();
    const cr = await a.enter("room:create", { name: "H", event: { catalog_id: "fixture-awards" } });
    if (!cr.ok) throw new Error();
    a.close();
    await waitFor(() => app.manager.get(cr.snapshot.code)?.connectedCount() === 0);
    app.manager.sweep(Date.now() + 16 * 60_000);
    expect(app.manager.size).toBe(0);
  });
});
