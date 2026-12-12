import { useEffect, useState } from "react";
import type { RoomSnapshot } from "@salas/shared";
import { BallotSheet } from "../components/BallotSheet";
import { BallotTools } from "../components/BallotTools";
import { CategoryStage } from "../components/CategoryStage";
import { ConnectionBadge } from "../components/ConnectionBadge";
import { EventPicker, choiceToSource, type EventChoice } from "../components/EventPicker";
import { HostPanel, runHost } from "../components/HostPanel";
import { Icon } from "../components/Icon";
import { LiveAnnouncer } from "../components/LiveAnnouncer";
import { ConfirmDialog, Modal } from "../components/Modal";
import { PlayerList } from "../components/PlayerList";
import { Scoreboard } from "../components/Scoreboard";
import { PHASE_LABEL, focusCategory, inviteLink, isHost, myVoteCount } from "../lib/derive";
import { copyText } from "../lib/download";
import { describeFailure } from "../lib/errors";
import { useCatalog } from "../lib/useCatalog";
import type { ConnStatus } from "../realtime/roomStore";
import { roomStore } from "../realtime/store";

interface Props {
  snap: RoomSnapshot;
  status: ConnStatus;
  myName: string;
}

type PendingVote = { category: string; nominee: string | null } | null;

export function Room({ snap, status, myName }: Props) {
  const amHost = isHost(snap);
  const focus = focusCategory(snap);
  const onStage = snap.phase !== "lobby" && snap.phase !== "finished" && focus !== null;
  const [view, setView] = useState<"stage" | "ballot">("stage");
  const [pending, setPending] = useState<PendingVote>(null);
  const [pickingWinner, setPickingWinner] = useState(false);
  const [changingEvent, setChangingEvent] = useState(false);
  const [confirmLeave, setConfirmLeave] = useState(false);

  // Nova categoria no palco: volta para a visão do palco.
  useEffect(() => {
    if (snap.focus_category_id) setView("stage");
    setPickingWinner(false);
  }, [snap.focus_category_id]);
  useEffect(() => {
    if (!amHost) setPickingWinner(false);
  }, [amHost]);

  const vote = async (category: string, nominee: string | null) => {
    if (pending) return;
    setPending({ category, nominee });
    const r = await roomStore.castVote(category, nominee);
    setPending(null);
    if (!r.ok) roomStore.notify("error", describeFailure(r));
  };

  const pickWinner = async (nomineeId: string) => {
    if (!focus) return;
    const ok = await runHost(roomStore.call("host:winner", { category_id: focus.id, nominee_id: nomineeId }));
    if (ok) setPickingWinner(false);
  };

  const showStage = onStage && view === "stage";
  const ballot = (
    <BallotSheet
      snap={snap}
      pending={pending}
      onVote={(c, n) => void vote(c, n)}
      toolbar={<BallotTools snap={snap} myName={myName} />}
    />
  );

  return (
    <div className={`room${amHost ? " room--host" : ""}`}>
      <LiveAnnouncer snap={snap} />
      <RoomHeader snap={snap} status={status} onLeave={() => setConfirmLeave(true)} />

      <div className="room__grid">
        <main className="room__main">
          {snap.phase === "finished" ? (
            <Scoreboard snap={snap} />
          ) : (
            <>
              {onStage && (
                <div className="tabs" role="tablist" aria-label="Visão">
                  <button type="button" role="tab" aria-selected={view === "stage"} className="tabs__btn" onClick={() => setView("stage")}>
                    No palco
                  </button>
                  <button type="button" role="tab" aria-selected={view === "ballot"} className="tabs__btn" onClick={() => setView("ballot")}>
                    Minha cédula{" "}
                    <span className="tabs__count">
                      {myVoteCount(snap)}/{snap.event.categories.length}
                    </span>
                  </button>
                </div>
              )}
              {showStage && focus ? (
                <CategoryStage
                  snap={snap}
                  category={focus}
                  kicker="No palco agora"
                  pendingNominee={pending?.category === focus.id ? (pending.nominee ?? null) : null}
                  onVote={(n) => void vote(focus.id, n)}
                  pickingWinner={amHost && pickingWinner}
                  onPickWinner={(n) => void pickWinner(n)}
                />
              ) : (
                <>
                  {!onStage && <Lobby snap={snap} />}
                  {ballot}
                </>
              )}
            </>
          )}
        </main>

        <aside className="room__aside">
          {amHost && (
            <HostPanel
              snap={snap}
              pickingWinner={pickingWinner}
              setPickingWinner={setPickingWinner}
              onChangeEvent={() => setChangingEvent(true)}
            />
          )}
          <PlayerList
            snap={snap}
            onKick={(p) => void runHost(roomStore.call("host:kick", { player_id: p.id }))}
            onTransfer={(p) => void runHost(roomStore.call("host:transfer", { player_id: p.id }))}
          />
        </aside>
      </div>

      {changingEvent && <ChangeEventModal onClose={() => setChangingEvent(false)} />}
      {confirmLeave && (
        <ConfirmDialog
          title="Sair da sala?"
          message={
            amHost
              ? "Você apresenta esta sala. Ao sair, o comando passa para outra pessoa."
              : "Seus votos ficam guardados por um tempo se você voltar com o mesmo aparelho."
          }
          confirmLabel="Sair da sala"
          danger
          onCancel={() => setConfirmLeave(false)}
          onConfirm={() => {
            setConfirmLeave(false);
            void roomStore.leave();
          }}
        />
      )}
    </div>
  );
}

function RoomHeader({ snap, status, onLeave }: { snap: RoomSnapshot; status: ConnStatus; onLeave: () => void }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    const ok = await copyText(inviteLink(snap.code));
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } else roomStore.notify("error", "Não foi possível copiar. O código da sala é " + snap.code);
  };

  return (
    <header className="rhead">
      <div className="rhead__event">
        <span className="rhead__name">{snap.event.name}</span>
        <span className="rhead__phase">{PHASE_LABEL[snap.phase]}</span>
      </div>
      <button type="button" className="rhead__code" onClick={() => void copy()} aria-label={`Copiar link de convite da sala ${snap.code}`}>
        <span className="code">{snap.code}</span>
        <span className="rhead__copy">
          <Icon name={copied ? "check" : "copy"} size={16} /> {copied ? "Link copiado" : "Convidar"}
        </span>
      </button>
      <div className="rhead__right">
        <ConnectionBadge status={status} />
        <button type="button" className="btn btn--ghost btn--sm" onClick={onLeave}>
          Sair
        </button>
      </div>
    </header>
  );
}

function Lobby({ snap }: { snap: RoomSnapshot }) {
  const amHost = isHost(snap);
  return (
    <section className="lobby" aria-labelledby="lobby-title">
      <div className="stage__light" aria-hidden="true" />
      <h2 id="lobby-title" className="stage__title">
        {snap.event.name}
        {snap.event.edition ? ` ${snap.event.edition}` : ""}
      </h2>
      <p className="lobby__text">
        {amHost
          ? "Você apresenta. Quando a transmissão anunciar uma categoria, busque por ela no comando e coloque no palco."
          : snap.phase === "lobby" && Object.keys(snap.revealed).length > 0
            ? "Intervalo. Aproveite para completar a cédula antes da próxima categoria."
            : "Preencha sua cédula enquanto a cerimônia não começa. Você pode mudar qualquer voto até a categoria ser revelada."}
      </p>
    </section>
  );
}

function ChangeEventModal({ onClose }: { onClose: () => void }) {
  const { catalog, loading, error, retry } = useCatalog();
  const [choice, setChoice] = useState<EventChoice>(null);
  const [busy, setBusy] = useState(false);
  const source = choiceToSource(choice);
  return (
    <Modal
      title="Trocar evento"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn btn--ghost" onClick={onClose}>
            Cancelar
          </button>
          <button
            type="button"
            className="btn btn--gold"
            disabled={!source || busy}
            onClick={async () => {
              if (!source) return;
              setBusy(true);
              const ok = await runHost(roomStore.call("host:set_event", { event: source }));
              setBusy(false);
              if (ok) onClose();
            }}
          >
            {busy ? "Trocando…" : "Trocar evento"}
          </button>
        </>
      }
    >
      <p className="warn">Trocar o evento apaga todos os votos e vencedores desta sala.</p>
      <EventPicker catalog={catalog} loading={loading} error={error} onRetry={retry} value={choice} onChange={setChoice} name="evento-trocar" />
    </Modal>
  );
}
