import {
  applyDeltaBatch,
  type ClientToServerEvents,
  type CreateRoomPayload,
  type DeltaBatch,
  type JoinedAck,
  type JoinRoomPayload,
  type RoomSnapshot,
} from "@salas/shared";
import type { FailedAck } from "../lib/errors";
import type { SavedSession, SessionStorage } from "../lib/storage";
import type { SocketLike } from "./socket";

export type ConnStatus = "idle" | "waking" | "connecting" | "connected" | "reconnecting" | "disconnected";

export interface Notice {
  id: number;
  kind: "info" | "error" | "kicked" | "closed";
  message: string;
}

export interface RoomState {
  status: ConnStatus;
  /** true quando a primeira tentativa de /health falhou (servidor hibernando). */
  wakingSlow: boolean;
  snapshot: RoomSnapshot | null;
  session: SavedSession | null;
  notice: Notice | null;
}

type EventName = keyof ClientToServerEvents;
export type PayloadOf<E extends EventName> = Parameters<ClientToServerEvents[E]>[0];
export type AckOf<E extends EventName> = Parameters<Parameters<ClientToServerEvents[E]>[1]>[0];
export type CallResult<E extends EventName> = AckOf<E> | FailedAck;

export interface RoomStoreDeps {
  createSocket: () => SocketLike;
  sessions: SessionStorage;
  /** Acorda o servidor (GET /health). Recebe callback para "está demorando". */
  wake: (onSlow: () => void) => Promise<boolean>;
  ackTimeoutMs?: number;
  connectTimeoutMs?: number;
}

export type RoomStore = ReturnType<typeof createRoomStore>;

const INITIAL: RoomState = { status: "idle", wakingSlow: false, snapshot: null, session: null, notice: null };

export function createRoomStore(deps: RoomStoreDeps) {
  const ackTimeoutMs = deps.ackTimeoutMs ?? 8000;
  const connectTimeoutMs = deps.connectTimeoutMs ?? 25_000;

  let state: RoomState = INITIAL;
  const listeners = new Set<() => void>();
  let socket: SocketLike | null = null;
  let connecting: Promise<boolean> | null = null;
  let resyncInFlight: Promise<void> | null = null;
  let rejoinInFlight: Promise<void> | null = null;
  /** Deltas recebidos sem snapshot base ou durante resync. */
  let pending: DeltaBatch[] = [];
  let noticeSeq = 0;
  let resyncCount = 0;

  function setState(patch: Partial<RoomState>): void {
    state = { ...state, ...patch };
    for (const l of listeners) l();
  }

  function notify(kind: Notice["kind"], message: string): void {
    setState({ notice: { id: ++noticeSeq, kind, message } });
  }

  // -------------------------------------------------------------------------
  // Chamadas com ack + timeout
  // -------------------------------------------------------------------------

  function call<E extends EventName>(event: E, payload: PayloadOf<E>): Promise<CallResult<E>> {
    return new Promise((resolve) => {
      const s = socket;
      if (!s || !s.connected) {
        resolve({ ok: false, error: "disconnected" });
        return;
      }
      let done = false;
      const timer = setTimeout(() => {
        if (done) return;
        done = true;
        resolve({ ok: false, error: "timeout" });
      }, ackTimeoutMs);
      s.emit(event, payload, (response: unknown) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        if (!response || typeof response !== "object" || !("ok" in response)) {
          resolve({ ok: false, error: "internal" });
          return;
        }
        resolve(response as CallResult<E>);
      });
    });
  }

  // -------------------------------------------------------------------------
  // Deltas
  // -------------------------------------------------------------------------

  function setSnapshot(snap: RoomSnapshot): void {
    setState({ snapshot: snap });
    checkStillMember(snap);
  }

  /** Se eu sumi da lista de jogadores, fui removido (ex.: player_left kicked). */
  function checkStillMember(snap: RoomSnapshot): void {
    if (!snap.players.some((p) => p.id === snap.you.player_id)) {
      endSession("kicked", "Você foi removido da sala.");
    }
  }

  function handleDelta(batch: DeltaBatch): void {
    if (!batch || typeof batch.v !== "number" || !Array.isArray(batch.ops)) return;
    const snap = state.snapshot;
    if (!snap || resyncInFlight || rejoinInFlight) {
      pending.push(batch);
      return;
    }
    const r = applyDeltaBatch(snap, batch);
    if (r.kind === "applied") setSnapshot(r.state);
    else if (r.kind === "gap") {
      pending.push(batch);
      void requestResync();
    }
    // duplicate: ignora
  }

  /** Aplica deltas guardados em ordem. Retorna true se encontrou nova lacuna. */
  function flushPending(): boolean {
    const snap0 = state.snapshot;
    if (!snap0) return false;
    const queue = pending.filter((b) => b.v > snap0.state_version).sort((a, b) => a.v - b.v);
    pending = [];
    let snap = snap0;
    for (let i = 0; i < queue.length; i++) {
      const r = applyDeltaBatch(snap, queue[i]!);
      if (r.kind === "applied") snap = r.state;
      else if (r.kind === "gap") {
        pending = queue.slice(i);
        if (snap !== snap0) setSnapshot(snap);
        return true;
      }
    }
    if (snap !== snap0) setSnapshot(snap);
    return false;
  }

  function requestResync(): Promise<void> {
    if (resyncInFlight) return resyncInFlight;
    resyncCount++;
    resyncInFlight = (async () => {
      const r = await call("room:resync", {});
      resyncInFlight = null;
      if (r.ok) {
        setState({ snapshot: r.snapshot });
        checkStillMember(r.snapshot);
        if (flushPending()) void requestResync();
      } else if (r.error === "not_in_room" || r.error === "session_invalid") {
        void rejoin();
      }
      // timeout/disconnected: a reconexão fará room:join e trará snapshot novo.
    })();
    return resyncInFlight;
  }

  // -------------------------------------------------------------------------
  // Conexão
  // -------------------------------------------------------------------------

  function inRoom(): boolean {
    return state.session !== null && state.snapshot !== null;
  }

  function attachSocket(): SocketLike {
    const s = deps.createSocket();
    s.on("connect", () => {
      if (inRoom()) void rejoin();
      else setState({ status: "connected" });
    });
    s.on("disconnect", (reason: string) => {
      if (reason === "io client disconnect") {
        setState({ status: "idle" });
        return;
      }
      if (inRoom()) {
        setState({ status: "reconnecting" });
        // Desconexão iniciada pelo servidor não reconecta sozinha.
        if (reason === "io server disconnect") s.connect();
      } else {
        setState({ status: reason === "io server disconnect" ? "idle" : "reconnecting" });
      }
    });
    s.on("room:delta", (batch: DeltaBatch) => handleDelta(batch));
    s.on("room:kicked", (p: { reason?: string } | undefined) => {
      void p;
      endSession("kicked", "Você foi removido da sala pelo host.");
    });
    s.on("room:closed", (p: { reason?: string } | undefined) => {
      const reasons: Record<string, string> = {
        server_restart: "O servidor reiniciou e a sala foi encerrada. Crie uma nova sala para continuar.",
        replaced: "Você abriu esta sala em outra aba ou aparelho; esta janela foi desconectada.",
        idle_timeout: "A sala foi encerrada por inatividade.",
      };
      endSession("closed", (p?.reason && reasons[p.reason]) || "A sala foi encerrada.");
    });
    return s;
  }

  function waitForConnect(s: SocketLike): Promise<boolean> {
    if (s.connected) return Promise.resolve(true);
    return new Promise((resolve) => {
      const onConnect = () => {
        cleanup();
        resolve(true);
      };
      const timer = setTimeout(() => {
        cleanup();
        resolve(s.connected);
      }, connectTimeoutMs);
      function cleanup() {
        clearTimeout(timer);
        s.off("connect", onConnect);
      }
      s.on("connect", onConnect);
      s.connect();
    });
  }

  function ensureConnected(): Promise<boolean> {
    if (socket?.connected) return Promise.resolve(true);
    if (connecting) return connecting;
    connecting = (async () => {
      setState({ status: "waking", wakingSlow: false });
      const awake = await deps.wake(() => setState({ wakingSlow: true }));
      if (!awake) {
        setState({ status: "disconnected", wakingSlow: false });
        return false;
      }
      setState({ status: "connecting", wakingSlow: false });
      socket ??= attachSocket();
      const ok = await waitForConnect(socket);
      if (!ok) setState({ status: "disconnected" });
      return ok;
    })().finally(() => {
      connecting = null;
    });
    return connecting;
  }

  function adoptJoin(ack: JoinedAck, name: string): void {
    const session = { code: ack.snapshot.code, session_token: ack.session_token, name };
    deps.sessions.save(session);
    setState({
      session: { ...session, saved_at: Date.now() },
      snapshot: ack.snapshot,
      status: "connected",
    });
    if (flushPending()) void requestResync();
  }

  /** Reassocia a sessão após reconexão do socket (recebe snapshot novo). */
  function rejoin(): Promise<void> {
    if (rejoinInFlight) return rejoinInFlight;
    const session = state.session;
    if (!session) return Promise.resolve();
    setState({ status: "reconnecting" });
    rejoinInFlight = (async () => {
      pending = [];
      const r = await call("room:join", {
        code: session.code,
        name: session.name,
        session_token: session.session_token,
      });
      rejoinInFlight = null;
      if (r.ok) adoptJoin(r, session.name);
      else if (r.error === "timeout" || r.error === "disconnected") {
        setState({ status: socket?.connected ? "connected" : "reconnecting" });
        if (socket?.connected) void rejoin();
      } else {
        endSession("error", "Não foi possível voltar para a sala: a sessão expirou ou a sala foi encerrada.");
        setState({ status: socket?.connected ? "connected" : "idle" });
      }
    })();
    return rejoinInFlight;
  }

  function endSession(kind: Notice["kind"], message: string): void {
    const code = state.session?.code ?? state.snapshot?.code;
    // Na expulsão o token fica salvo: uma nova tentativa de entrar reenvia o mesmo
    // token e o servidor responde "banned" (bloqueio de reentrada).
    if (code && kind !== "kicked") deps.sessions.remove(code);
    pending = [];
    setState({ session: null, snapshot: null });
    notify(kind, message);
  }

  // -------------------------------------------------------------------------
  // Ações públicas
  // -------------------------------------------------------------------------

  async function joinRoom(p: JoinRoomPayload): Promise<CallResult<"room:join">> {
    if (!(await ensureConnected())) return { ok: false, error: "server_unreachable" };
    const saved = deps.sessions.get(p.code);
    const token = p.session_token ?? saved?.session_token;
    let r = await call("room:join", token ? { ...p, session_token: token } : p);
    if (!r.ok && token && r.error === "session_invalid") {
      deps.sessions.remove(p.code);
      r = await call("room:join", { ...p, session_token: undefined });
    }
    if (r.ok) adoptJoin(r, p.name);
    return r;
  }

  async function createRoom(p: CreateRoomPayload): Promise<CallResult<"room:create">> {
    if (!(await ensureConnected())) return { ok: false, error: "server_unreachable" };
    const r = await call("room:create", p);
    if (r.ok) adoptJoin(r, p.name);
    return r;
  }

  /** Tenta voltar a uma sala salva (após F5). */
  async function resume(code: string): Promise<CallResult<"room:join"> | null> {
    const saved = deps.sessions.get(code);
    if (!saved) return null;
    return joinRoom({ code: saved.code, name: saved.name, session_token: saved.session_token });
  }

  async function leave(): Promise<void> {
    if (socket?.connected && state.session) await call("room:leave", {});
    const code = state.session?.code;
    if (code) deps.sessions.remove(code);
    pending = [];
    setState({ session: null, snapshot: null });
    socket?.disconnect();
  }

  /** Atualiza meus votos (privados) a partir do ack do servidor. */
  function setMyVotes(votes: Record<string, string>): void {
    const snap = state.snapshot;
    if (!snap) return;
    setState({ snapshot: { ...snap, you: { ...snap.you, votes } } });
  }

  async function castVote(category_id: string, nominee_id: string | null): Promise<CallResult<"vote:cast">> {
    const r = await call("vote:cast", { category_id, nominee_id });
    if (r.ok) setMyVotes(r.votes);
    return r;
  }

  async function importVotes(votes: { category_id: string; nominee_id: string }[]): Promise<CallResult<"vote:import">> {
    const r = await call("vote:import", { votes });
    if (r.ok) setMyVotes(r.votes);
    return r;
  }

  return {
    getState: () => state,
    subscribe(l: () => void): () => void {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    call,
    ensureConnected,
    joinRoom,
    createRoom,
    resume,
    leave,
    castVote,
    importVotes,
    requestResync,
    dismissNotice: () => setState({ notice: null }),
    notify,
    /** Para testes/diagnóstico. */
    debug: { resyncCount: () => resyncCount, pendingCount: () => pending.length },
  };
}
