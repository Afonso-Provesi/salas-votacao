import { useState } from "react";
import type { RoomSnapshot } from "@salas/shared";
import { categoryStatus, myVoteCount, sortedCategories } from "../lib/derive";
import { Icon } from "./Icon";
import { NomineeImage } from "./NomineeImage";

interface Props {
  snap: RoomSnapshot;
  pending: { category: string; nominee: string | null } | null;
  onVote: (categoryId: string, nomineeId: string | null) => void;
  toolbar?: React.ReactNode;
}

export function BallotSheet({ snap, pending, onVote, toolbar }: Props) {
  const cats = sortedCategories(snap);
  const done = myVoteCount(snap);
  const [open, setOpen] = useState<string | null>(() => cats.find((c) => !snap.you.votes[c.id] && !snap.revealed[c.id])?.id ?? null);

  return (
    <section className="ballot" aria-labelledby="ballot-title">
      <header className="ballot__head">
        <div>
          <h2 id="ballot-title">Minha cédula</h2>
          <p className="ballot__progress">
            <strong>{done}</strong> de {cats.length} categorias votadas
          </p>
          <span className="meter" aria-hidden="true">
            <span style={{ width: cats.length ? `${(done / cats.length) * 100}%` : 0 }} />
          </span>
        </div>
        {toolbar}
      </header>

      <ol className="ballot__list">
        {cats.map((c) => {
          const status = categoryStatus(snap, c.id);
          const locked = status !== "pending";
          const mine = snap.you.votes[c.id];
          const mineName = c.nominees.find((n) => n.id === mine)?.name;
          const winnerName = c.nominees.find((n) => n.id === snap.winners[c.id])?.name;
          const isOpen = open === c.id;
          return (
            <li key={c.id} className={`bcat bcat--${status}${isOpen ? " is-open" : ""}`}>
              <button
                type="button"
                className="bcat__head"
                aria-expanded={isOpen}
                aria-controls={`bcat-${c.id}`}
                onClick={() => setOpen(isOpen ? null : c.id)}
              >
                <span className="bcat__name">{c.name}</span>
                <span className="bcat__pick">
                  {locked && <Icon name="lock" size={14} label="Travada" />}
                  {mineName ? mineName : <span className="muted">Sem voto</span>}
                </span>
              </button>
              {isOpen && (
                <div className="bcat__body" id={`bcat-${c.id}`}>
                  {locked && (
                    <p className="bcat__note">
                      {winnerName ? `Venceu: ${winnerName}.` : "Votos revelados."} Esta categoria não aceita mais votos.
                    </p>
                  )}
                  <ul className="bnoms">
                    {c.nominees.map((n) => {
                      const selected = mine === n.id;
                      const isPending = pending?.category === c.id && pending.nominee === n.id;
                      return (
                        <li key={n.id}>
                          <button
                            type="button"
                            className={`bnom${selected ? " bnom--mine" : ""}${snap.winners[c.id] === n.id ? " bnom--winner" : ""}`}
                            aria-pressed={selected}
                            aria-busy={isPending || undefined}
                            disabled={locked}
                            onClick={() => {
                              onVote(c.id, selected ? null : n.id);
                              // primeiro voto na categoria: abre a próxima ainda sem voto
                              if (!selected && !mine) {
                                const next = cats.find((x) => x.id !== c.id && !snap.you.votes[x.id] && !snap.revealed[x.id]);
                                if (next) setOpen(next.id);
                              }
                            }}
                          >
                            <NomineeImage id={n.id} name={n.name} url={n.image_url} size="thumb" />
                            <span className="bnom__text">
                              <span className="bnom__name">{n.name}</span>
                              {n.subtitle && <span className="bnom__sub">{n.subtitle}</span>}
                            </span>
                            {selected && <Icon name="check" label="Seu voto" />}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
