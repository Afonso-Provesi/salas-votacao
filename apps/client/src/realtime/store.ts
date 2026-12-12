import { useSyncExternalStore } from "react";
import { SERVER_URL } from "../config";
import { browserKV, SessionStorage } from "../lib/storage";
import { createRoomStore, type RoomState } from "./roomStore";
import { createSocket } from "./socket";
import { wakeServer } from "./wake";

export const sessions = new SessionStorage(browserKV());

export const roomStore = createRoomStore({
  createSocket: () => createSocket(SERVER_URL),
  sessions,
  wake: (onSlow) => wakeServer(SERVER_URL, { onSlow }),
});

export function useRoomState(): RoomState {
  return useSyncExternalStore(roomStore.subscribe, roomStore.getState, roomStore.getState);
}

export function useRoomSelector<T>(select: (s: RoomState) => T): T {
  return useSyncExternalStore(
    roomStore.subscribe,
    () => select(roomStore.getState()),
    () => select(roomStore.getState()),
  );
}
