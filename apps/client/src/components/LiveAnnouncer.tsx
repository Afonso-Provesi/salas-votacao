import { useEffect, useRef, useState } from "react";
import type { RoomSnapshot } from "@salas/shared";

/** Anuncia mudanças de fase para leitores de tela. */
export function LiveAnnouncer({ snap }: { snap: RoomSnapshot }) {
  const [message, setMessage] = useState("");
  const prev = useRef<string>("");
  const cat = snap.event.categories.find((c) => c.id === snap.focus_category_id);
  const winnerId = cat ? snap.winners[cat.id] : undefined;
  const key = `${snap.phase}|${snap.focus_category_id}|${winnerId ?? ""}`;

  useEffect(() => {
    if (prev.current === key) return;
    const first = prev.current === "";
    prev.current = key;
    if (first) return;
    let m = "";
    switch (snap.phase) {
      case "lobby":
        m = "De volta ao lobby.";
        break;
      case "category_focus":
        m = cat ? `Votação aberta: ${cat.name}.` : "";
        break;
      case "reveal_votes":
        m = cat ? `Categoria revelada: ${cat.name}.` : "";
        break;
      case "winner_selected": {
        const w = cat?.nominees.find((n) => n.id === winnerId);
        m = cat && w ? `Vencedor de ${cat.name}: ${w.name}.` : "";
        break;
      }
      case "finished":
        m = "Cerimônia encerrada. Veja o placar.";
    }
    setMessage(m);
  }, [key, snap.phase, cat, winnerId]);

  return (
    <div className="sr-only" aria-live="polite" aria-atomic="true">
      {message}
    </div>
  );
}
