import type { ConnStatus } from "../realtime/roomStore";

const LABEL: Record<ConnStatus, string> = {
  idle: "Desconectado",
  waking: "Acordando servidor",
  connecting: "Conectando",
  connected: "Ao vivo",
  reconnecting: "Reconectando",
  disconnected: "Sem conexão",
};

export function ConnectionBadge({ status }: { status: ConnStatus }) {
  return (
    <span className={`conn conn--${status}`} role="status" aria-live="polite">
      <span className="conn__dot" aria-hidden="true" />
      {LABEL[status]}
    </span>
  );
}
