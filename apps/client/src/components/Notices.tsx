import { useEffect } from "react";
import { roomStore, useRoomSelector } from "../realtime/store";
import { Icon } from "./Icon";

export function Notices() {
  const notice = useRoomSelector((s) => s.notice);

  useEffect(() => {
    if (!notice || notice.kind === "kicked" || notice.kind === "closed") return;
    const t = setTimeout(() => roomStore.dismissNotice(), 6000);
    return () => clearTimeout(t);
  }, [notice]);

  if (!notice) return null;
  return (
    <div className={`toast toast--${notice.kind}`} role={notice.kind === "info" ? "status" : "alert"}>
      <span>{notice.message}</span>
      <button type="button" className="btn btn--icon" aria-label="Dispensar aviso" onClick={() => roomStore.dismissNotice()}>
        <Icon name="close" />
      </button>
    </div>
  );
}

export function WakingBanner() {
  const { status, wakingSlow } = useRoomSelector((s) => s);
  if (status === "waking" && wakingSlow) {
    return (
      <div className="banner" role="status">
        <span className="banner__spin" aria-hidden="true" />
        Acordando o servidor… pode levar até 1 minuto.
      </div>
    );
  }
  if (status === "reconnecting") {
    return (
      <div className="banner banner--warn" role="status">
        <span className="banner__spin" aria-hidden="true" />
        Conexão perdida. Reconectando…
      </div>
    );
  }
  if (status === "disconnected") {
    return (
      <div className="banner banner--err" role="alert">
        O servidor não respondeu. Verifique sua internet e tente de novo.
      </div>
    );
  }
  return null;
}
