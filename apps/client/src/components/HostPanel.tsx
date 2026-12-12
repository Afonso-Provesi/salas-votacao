import { useState } from "react";
import type { RoomSnapshot } from "@salas/shared";
import { categoryStatus, focusCategory, sortedCategories, type CategoryStatus } from "../lib/derive";
import { describeFailure } from "../lib/errors";
import { roomStore } from "../realtime/store";
import type { CallResult } from "../realtime/roomStore";
import { HostSearch } from "./HostSearch";
import { Icon } from "./Icon";
import { ConfirmDialog } from "./Modal";

const STATUS_LABEL: Record<CategoryStatus, string> = {
  pending: "Pendente",
  revealed: "Revelada",
  winner: "Vencedor marcado",
};

interface Props {
  snap: RoomSnapshot;
  pickingWinner: boolean;
  setPickingWinner: (v: boolean) => void;
  onChangeEvent: () => void;
}

export async function runHost<E extends Parameters<typeof roomStore.call>[0]>(
  p: Promise<CallResult<E>>,
): Promise<boolean> {
  const r = await p;
  if (!r.ok) roomStore.notify("error", describeFailure(r));
  return r.ok;
}

export function HostPanel({ snap, pickingWinner, setPickingWinner, onChangeEvent }: Props) {
  const [busy, setBusy] = useState(false);
  const [confirmFinish, setConfirmFinish] = useState(false);
  const focus = focusCategory(snap);
  const cats = sortedCategories(snap);
  const revealedCount = cats.filter((c) => snap.revealed[c.id]).length;

  const act = async <E extends Parameters<typeof roomStore.call>[0]>(p: () => Promise<CallResult<E>>) => {
    setBusy(true);
    const ok = await runHost(p());
    setBusy(false);
    return ok;
  };

  const focusOn = (id: string) => {
    setPickingWinner(false);
    void act(() => roomStore.call("host:focus", { category_id: id }));
  };

  const focusRevealed = focus ? snap.revealed[focus.id] !== undefined : false;
  const focusWinner = focus ? snap.winners[focus.id] : undefined;

  return (
    <section className="panel host" aria-labelledby="host-title">
      <header className="panel__head">
        <h2 id="host-title">Comando da cerimônia</h2>
        <span className="panel__aside">
          {revealedCount} de {cats.length} reveladas
        </span>
      </header>

      <HostSearch
        event={snap.event}
        statusOf={(id) => STATUS_LABEL[categoryStatus(snap, id)]}
        onFocusCategory={focusOn}
      />

      {focus && snap.phase !== "lobby" && snap.phase !== "finished" && (
        <div className="hostbar" role="group" aria-label={`Ações para ${focus.name}`}>
          <span className="hostbar__now">
            No palco: <strong>{focus.name}</strong>
          </span>
          <div className="hostbar__actions">
            {!focusRevealed && (
              <button
                type="button"
                className="btn btn--gold"
                disabled={busy}
                onClick={() => void act(() => roomStore.call("host:reveal", { category_id: focus.id }))}
              >
                <Icon name="eye" /> Revelar votos
              </button>
            )}
            {focusRevealed && (
              <button
                type="button"
                className={`btn ${pickingWinner ? "btn--ghost" : "btn--gold"}`}
                aria-pressed={pickingWinner}
                disabled={busy}
                onClick={() => setPickingWinner(!pickingWinner)}
              >
                <Icon name="trophy" /> {pickingWinner ? "Cancelar seleção" : focusWinner ? "Trocar vencedor" : "Marcar vencedor"}
              </button>
            )}
            {focusWinner && !pickingWinner && (
              <button
                type="button"
                className="btn btn--ghost"
                disabled={busy}
                onClick={() => void act(() => roomStore.call("host:winner", { category_id: focus.id, nominee_id: null }))}
              >
                Desmarcar vencedor
              </button>
            )}
          </div>
        </div>
      )}

      <ol className="hcats" aria-label="Categorias">
        {cats.map((c) => {
          const status = categoryStatus(snap, c.id);
          const isFocus = snap.focus_category_id === c.id && snap.phase !== "lobby";
          return (
            <li key={c.id} className={`hcat hcat--${status}${isFocus ? " is-focus" : ""}`}>
              <span className="hcat__dot" aria-hidden="true" />
              <span className="hcat__text">
                <span className="hcat__name">{c.name}</span>
                <span className="hcat__status">
                  {isFocus ? "No palco agora" : STATUS_LABEL[status]}
                  {status === "pending" && ` (${(snap.voted[c.id] ?? []).length} votos)`}
                </span>
              </span>
              <button
                type="button"
                className="btn btn--sm btn--ghost"
                disabled={busy || isFocus}
                onClick={() => focusOn(c.id)}
                aria-label={`Focar ${c.name}`}
              >
                Focar
              </button>
            </li>
          );
        })}
      </ol>

      <div className="host__footer">
        {snap.phase === "lobby" ? (
          <button type="button" className="btn btn--ghost" onClick={onChangeEvent} disabled={busy}>
            Trocar evento
          </button>
        ) : (
          <button
            type="button"
            className="btn btn--ghost"
            disabled={busy}
            onClick={() => {
              setPickingWinner(false);
              void act(() => roomStore.call("host:lobby", {}));
            }}
          >
            Voltar ao lobby
          </button>
        )}
        {snap.phase !== "finished" && (
          <button type="button" className="btn btn--danger-ghost" onClick={() => setConfirmFinish(true)} disabled={busy}>
            Encerrar evento
          </button>
        )}
      </div>

      {confirmFinish && (
        <ConfirmDialog
          title="Encerrar a cerimônia?"
          message="Todos vão para o placar final. Categorias ainda não reveladas ficam de fora da contagem."
          confirmLabel="Encerrar e mostrar placar"
          danger
          onCancel={() => setConfirmFinish(false)}
          onConfirm={() => {
            setConfirmFinish(false);
            void act(() => roomStore.call("host:finish", {}));
          }}
        />
      )}
    </section>
  );
}
