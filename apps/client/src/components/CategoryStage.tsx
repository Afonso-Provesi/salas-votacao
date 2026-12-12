import type { CategoryDef, RoomSnapshot } from "@salas/shared";
import { isLocked, playersById, votersByNominee } from "../lib/derive";
import { Avatar } from "./Avatar";
import { Icon } from "./Icon";
import { NomineeCard, type CardMode } from "./NomineeCard";

interface Props {
  snap: RoomSnapshot;
  category: CategoryDef;
  pendingNominee: string | null;
  onVote: (nomineeId: string | null) => void;
  pickingWinner: boolean;
  onPickWinner: (nomineeId: string) => void;
  /** Rótulo acima do título (ex.: "No palco agora"). */
  kicker?: string;
}

export function CategoryStage({ snap, category, pendingNominee, onVote, pickingWinner, onPickWinner, kicker }: Props) {
  const locked = isLocked(snap, category.id);
  const players = playersById(snap);
  const votedIds = snap.voted[category.id] ?? [];
  const votedPlayers = votedIds.map((id) => players.get(id)).filter((p) => p !== undefined);
  const byNominee = votersByNominee(snap, category.id);
  const totalRevealed = locked ? Object.keys(snap.revealed[category.id] ?? {}).length : 0;
  const winner = snap.winners[category.id];
  const myVote = snap.you.votes[category.id];
  const mode: CardMode = pickingWinner ? "pick-winner" : locked ? "locked" : "vote";
  const myVoteRight = winner !== undefined && myVote === winner;

  return (
    <section className={`stage${locked ? " stage--locked" : ""}`} aria-labelledby={`cat-${category.id}`}>
      <div className="stage__light" aria-hidden="true" />
      <header className="stage__head">
        {kicker && <p className="stage__kicker">{kicker}</p>}
        <h2 className="stage__title" id={`cat-${category.id}`}>
          {category.name}
        </h2>
        <div className="stage__meta">
          {locked ? (
            <span className="pill pill--lock">
              <Icon name="lock" size={14} /> Votos travados
            </span>
          ) : (
            <span className="pill pill--open">Votação aberta</span>
          )}
          {winner && (
            <span className={`pill ${myVoteRight ? "pill--gold" : ""}`}>
              {myVote === undefined ? "Vencedor anunciado" : myVoteRight ? "Você acertou" : "Não foi dessa vez"}
            </span>
          )}
        </div>
        {!locked && (
          <div className="stage__voted" aria-live="polite">
            <span className="stage__voted-label">
              {votedPlayers.length === 0
                ? "Ninguém votou ainda"
                : `${votedPlayers.length} de ${snap.players.length} já ${votedPlayers.length === 1 ? "votou" : "votaram"}`}
            </span>
            <span className="avatar-row">
              {votedPlayers.map((p) => (
                <Avatar key={p.id} player={p} size="xs" />
              ))}
            </span>
          </div>
        )}
      </header>

      {pickingWinner && <p className="stage__hint">Toque no indicado que venceu.</p>}

      <div className="ncards">
        {category.nominees.map((n) => (
          <NomineeCard
            key={n.id}
            nominee={n}
            mode={mode}
            mine={myVote === n.id}
            pending={pendingNominee === n.id}
            voters={
              locked ? (byNominee.get(n.id) ?? []).map((id) => players.get(id)).filter((p) => p !== undefined) : undefined
            }
            totalVoters={totalRevealed}
            isWinner={winner === n.id}
            hasWinner={winner !== undefined}
            youId={snap.you.player_id}
            onActivate={() => {
              if (mode === "pick-winner") onPickWinner(n.id);
              else if (mode === "vote") onVote(myVote === n.id ? null : n.id);
            }}
          />
        ))}
      </div>
    </section>
  );
}
