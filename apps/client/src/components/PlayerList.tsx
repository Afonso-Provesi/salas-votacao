import { useState } from "react";
import type { PlayerPublic, RoomSnapshot } from "@salas/shared";
import { isHost, votedCountByPlayer } from "../lib/derive";
import { Avatar } from "./Avatar";
import { Icon } from "./Icon";
import { ConfirmDialog } from "./Modal";

interface Props {
  snap: RoomSnapshot;
  onKick: (p: PlayerPublic) => void;
  onTransfer: (p: PlayerPublic) => void;
}

type Pending = { kind: "kick" | "transfer"; player: PlayerPublic } | null;

export function PlayerList({ snap, onKick, onTransfer }: Props) {
  const amHost = isHost(snap);
  const counts = votedCountByPlayer(snap);
  const total = snap.event.categories.length;
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<Pending>(null);
  const online = snap.players.filter((p) => p.connected).length;

  const players = [...snap.players].sort(
    (a, b) => Number(b.id === snap.host_id) - Number(a.id === snap.host_id) || a.joined_at - b.joined_at,
  );

  return (
    <section className="panel players" aria-labelledby="players-title">
      <header className="panel__head">
        <h2 id="players-title">Na sala</h2>
        <span className="panel__aside">
          {online} de {snap.players.length} online
        </span>
      </header>
      <ul className="players__list">
        {players.map((p) => {
          const count = counts.get(p.id) ?? 0;
          const me = p.id === snap.you.player_id;
          return (
            <li key={p.id} className={`player${p.connected ? "" : " player--off"}`}>
              <Avatar player={p} size="md" crown={p.id === snap.host_id} />
              <span className="player__info">
                <span className="player__name">
                  {p.name}
                  {me && <span className="player__you"> (você)</span>}
                </span>
                <span className="player__sub">
                  {p.id === snap.host_id ? "Apresenta" : p.connected ? "Online" : "Desconectado"}
                  <span className="sr-only">,</span>
                  <span className="player__progress" aria-label={`${count} de ${total} votos`}>
                    <span style={{ width: total ? `${(count / total) * 100}%` : 0 }} />
                  </span>
                  <span className="player__count" aria-hidden="true">
                    {count}/{total}
                  </span>
                </span>
              </span>
              {amHost && !me && (
                <span className="player__menu">
                  <button
                    type="button"
                    className="btn btn--icon"
                    aria-label={`Ações para ${p.name}`}
                    aria-expanded={menuFor === p.id}
                    onClick={() => setMenuFor(menuFor === p.id ? null : p.id)}
                  >
                    <Icon name="more" />
                  </button>
                  {menuFor === p.id && (
                    <span className="menu" role="group" aria-label={`Ações para ${p.name}`}>
                      <button
                        type="button"
                        className="menu__item"
                        onClick={() => {
                          setMenuFor(null);
                          setConfirm({ kind: "transfer", player: p });
                        }}
                      >
                        Passar o comando
                      </button>
                      <button
                        type="button"
                        className="menu__item menu__item--danger"
                        onClick={() => {
                          setMenuFor(null);
                          setConfirm({ kind: "kick", player: p });
                        }}
                      >
                        Expulsar
                      </button>
                    </span>
                  )}
                </span>
              )}
            </li>
          );
        })}
      </ul>

      {confirm?.kind === "kick" && (
        <ConfirmDialog
          title={`Expulsar ${confirm.player.name}?`}
          message="A pessoa sai da sala agora e não consegue voltar com o mesmo convite."
          confirmLabel="Expulsar"
          danger
          onCancel={() => setConfirm(null)}
          onConfirm={() => {
            onKick(confirm.player);
            setConfirm(null);
          }}
        />
      )}
      {confirm?.kind === "transfer" && (
        <ConfirmDialog
          title={`Passar o comando para ${confirm.player.name}?`}
          message="Essa pessoa passa a conduzir a cerimônia. Você continua votando normalmente."
          confirmLabel="Passar o comando"
          onCancel={() => setConfirm(null)}
          onConfirm={() => {
            onTransfer(confirm.player);
            setConfirm(null);
          }}
        />
      )}
    </section>
  );
}
