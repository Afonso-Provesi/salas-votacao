import { computeScores, type RoomSnapshot } from "@salas/shared";
import { playersById, sortedCategories, votersByNominee } from "../lib/derive";
import { Avatar } from "./Avatar";
import { Icon } from "./Icon";
import { NomineeImage } from "./NomineeImage";

export function Scoreboard({ snap }: { snap: RoomSnapshot }) {
  const scores = computeScores(snap);
  const players = playersById(snap);
  const judgedCats = sortedCategories(snap).filter((c) => snap.winners[c.id]);

  // posição com empates (mesmo número de acertos e julgadas)
  let lastKey = "";
  let lastPos = 0;
  const ranked = scores.map((s, i) => {
    const key = `${s.correct}/${s.judged}`;
    if (key !== lastKey) {
      lastPos = i + 1;
      lastKey = key;
    }
    return { ...s, pos: lastPos };
  });

  return (
    <section className="finale" aria-labelledby="finale-title">
      <div className="stage__light" aria-hidden="true" />
      <header className="finale__head">
        <h2 id="finale-title" className="stage__title">
          Placar final
        </h2>
        <p className="muted">
          {snap.event.name}
          {snap.event.edition ? ` ${snap.event.edition}` : ""}: {judgedCats.length} de {snap.event.categories.length} categorias
          julgadas
        </p>
      </header>

      {ranked.length === 0 ? (
        <p className="muted">Ninguém na sala.</p>
      ) : (
        <ol className="ranking">
          {ranked.map((r) => {
            const p = players.get(r.player_id);
            if (!p) return null;
            return (
              <li key={r.player_id} className={`rank${r.pos === 1 && r.correct > 0 ? " rank--first" : ""}`}>
                <span className="rank__pos" aria-label={`${r.pos}º lugar`}>
                  {r.pos}
                </span>
                <Avatar player={p} size="md" />
                <span className="rank__name">
                  {p.name}
                  {p.id === snap.you.player_id && <span className="player__you"> (você)</span>}
                </span>
                <span className="rank__score">
                  <strong>{r.correct}</strong>
                  <span className="muted"> de {r.judged}</span>
                </span>
              </li>
            );
          })}
        </ol>
      )}

      {judgedCats.length > 0 && (
        <>
          <h3 className="finale__sub">Categoria por categoria</h3>
          <ul className="summary">
            {judgedCats.map((c) => {
              const w = c.nominees.find((n) => n.id === snap.winners[c.id]);
              const right = (votersByNominee(snap, c.id).get(snap.winners[c.id]!) ?? [])
                .map((id) => players.get(id))
                .filter((p) => p !== undefined);
              return (
                <li key={c.id} className="summary__item">
                  {w && <NomineeImage id={w.id} name={w.name} url={w.image_url} size="thumb" />}
                  <span className="summary__text">
                    <span className="summary__cat">{c.name}</span>
                    <span className="summary__win">
                      <Icon name="trophy" size={14} /> {w?.name ?? "?"}
                    </span>
                  </span>
                  <span className="avatar-row" aria-label={right.length ? `Acertaram: ${right.map((p) => p.name).join(", ")}` : "Ninguém acertou"}>
                    {right.length === 0 ? <span className="muted small">Ninguém acertou</span> : right.map((p) => <Avatar key={p.id} player={p} size="xs" />)}
                  </span>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
}
