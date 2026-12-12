import { io, type Socket } from "socket.io-client";
import type { ClientToServerEvents, ServerToClientEvents } from "@salas/shared";

export type TypedSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

/**
 * Interface mínima usada pelo roomStore. Desacopla o store do socket.io e
 * permite testes com um socket falso.
 */
export interface SocketLike {
  readonly connected: boolean;
  connect(): void;
  disconnect(): void;
  on(event: string, listener: (...args: any[]) => void): void;
  off(event: string, listener?: (...args: any[]) => void): void;
  emit(event: string, payload: unknown, ack: (response: unknown) => void): void;
}

export function createTypedSocket(url: string): TypedSocket {
  return io(url, {
    transports: ["websocket"],
    autoConnect: false,
    reconnection: true,
    reconnectionAttempts: Infinity,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 10_000,
    randomizationFactor: 0.5,
    timeout: 20_000,
  });
}

/** Adapta o socket tipado à interface mínima (tipagem forte fica no `call`). */
export function adaptSocket(s: TypedSocket): SocketLike {
  const loose = s as unknown as {
    on(e: string, l: (...a: any[]) => void): void;
    off(e: string, l?: (...a: any[]) => void): void;
    emit(e: string, p: unknown, ack: (r: unknown) => void): void;
  };
  return {
    get connected() {
      return s.connected;
    },
    connect: () => void s.connect(),
    disconnect: () => void s.disconnect(),
    on: (e, l) => loose.on(e, l),
    off: (e, l) => loose.off(e, l),
    emit: (e, p, ack) => loose.emit(e, p, ack),
  };
}

export function createSocket(url: string): SocketLike {
  return adaptSocket(createTypedSocket(url));
}
