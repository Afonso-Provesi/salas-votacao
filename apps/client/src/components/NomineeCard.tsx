import type { NomineeDef, PlayerPublic } from "@salas/shared";
import { Avatar } from "./Avatar";
import { Icon } from "./Icon";
import { NomineeImage } from "./NomineeImage";

export type CardMode = "vote" | "locked" | "pick-winner";

interface Props {
  nominee: NomineeDef;
  mode: CardMode;
  mine: boolean;
  pending?: boolean;
  /** Votos revelados neste indicado (undefined = ainda oculto). */
  voters?: PlayerPublic[];
  totalVoters?: number;
  isWinner?: boolean;
  hasWinner?: boolean;
  youId?: string;
  onActivate?: () => void;
}

export function NomineeCard({
  nominee,
  mode,
  mine,
  pending,
  voters,
  totalVoters = 0,
  isWinner,
  hasWinner,
  youId,
  onActivate,
}: Props) {
  const revealed = voters !== undefined;
  const cls = [
    "ncard",
    mine && "ncard--mine",
    isWinner && "ncard--winner",
    hasWinner && !isWinner && "ncard--loser",
    mode === "pick-winner" && "ncard--picking",
    pending && "ncard--pending",
  ]
    .filter(Boolean)
    .join(" ");

  const body = (
    <>
      <div className="ncard__media">
        <NomineeImage id={nominee.id} name={nominee.name} url={nominee.image_url} />
        {isWinner && (
          <span className="ncard__trophy">
            <Icon name="trophy" size={22} label="Vencedor" />
          </span>
        )}
        {mine && !isWinner && (
          <span className="ncard__mine-tag">
            <Icon name="check" size={16} /> Seu voto
          </span>
        )}
        {mine && isWinner && <span className="ncard__mine-tag ncard__mine-tag--won">Você acertou</span>}
      </div>
      <div className="ncard__text">
        <span className="ncard__name">{nominee.name}</span>
        {nominee.subtitle && <span className="ncard__sub">{nominee.subtitle}</span>}
      </div>
      {revealed && (
        <div className="ncard__votes">
          <span className="ncard__count">
            {voters.length} {voters.length === 1 ? "voto" : "votos"}
          </span>
          <span
            className="ncard__bar"
            style={{ ["--pct" as string]: totalVoters ? `${(voters.length / totalVoters) * 100}%` : "0%" }}
            aria-hidden="true"
          />
          <span className="ncard__voters">
            {voters.map((p, i) => (
              <span
                key={p.id}
                className={`ncard__voter${isWinner ? " is-right" : ""}${p.id === youId ? " is-you" : ""}`}
                style={{ ["--i" as string]: i }}
              >
                <Avatar player={p} size="sm" />
                <span className="sr-only">{p.name}</span>
              </span>
            ))}
          </span>
        </div>
      )}
    </>
  );

  if (mode === "vote") {
    return (
      <button
        type="button"
        className={cls}
        aria-pressed={mine}
        aria-busy={pending || undefined}
        onClick={onActivate}
        aria-label={mine ? `${nominee.name}: seu voto. Toque para retirar` : `Votar em ${nominee.name}`}
      >
        {body}
      </button>
    );
  }
  if (mode === "pick-winner") {
    return (
      <button type="button" className={cls} onClick={onActivate} aria-label={`Marcar ${nominee.name} como vencedor`}>
        {body}
      </button>
    );
  }
  return <div className={cls}>{body}</div>;
}
