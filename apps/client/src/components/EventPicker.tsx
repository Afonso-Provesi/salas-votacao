import { useState } from "react";
import type { EventDef, EventSource, EventSummary } from "@salas/shared";
import { EventEditor } from "./EventEditor";

export type EventChoice = { kind: "catalog"; id: string } | { kind: "custom"; event: EventDef } | null;

export function choiceToSource(c: EventChoice): EventSource | null {
  if (!c) return null;
  return c.kind === "catalog" ? { catalog_id: c.id } : { custom: c.event };
}

interface Props {
  catalog: EventSummary[];
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  value: EventChoice;
  onChange: (c: EventChoice) => void;
  name?: string;
}

export function EventPicker({ catalog, loading, error, onRetry, value, onChange, name = "evento" }: Props) {
  const [editing, setEditing] = useState(false);
  const custom = value?.kind === "custom" ? value.event : null;

  return (
    <fieldset className="picker">
      <legend className="field__label">Evento</legend>
      {loading && <p className="muted small">Carregando catálogo…</p>}
      {error && (
        <p className="error small" role="alert">
          {error}{" "}
          <button type="button" className="linkbtn" onClick={onRetry}>
            Tentar de novo
          </button>
        </p>
      )}
      {!loading && !error && catalog.length === 0 && <p className="muted small">O catálogo está vazio. Monte um evento personalizado.</p>}
      <div className="picker__list">
        {catalog.map((c) => (
          <label key={c.id} className={`pick${value?.kind === "catalog" && value.id === c.id ? " is-on" : ""}`}>
            <input
              type="radio"
              name={name}
              checked={value?.kind === "catalog" && value.id === c.id}
              onChange={() => onChange({ kind: "catalog", id: c.id })}
            />
            <span className="pick__name">
              {c.name}
              {c.edition && <span className="pick__ed"> {c.edition}</span>}
            </span>
            <span className="pick__meta">{c.categories_count} categorias</span>
          </label>
        ))}
        <label className={`pick pick--custom${custom ? " is-on" : ""}`}>
          <input
            type="radio"
            name={name}
            checked={!!custom}
            onChange={() => (custom ? onChange({ kind: "custom", event: custom }) : setEditing(true))}
          />
          <span className="pick__name">{custom ? custom.name : "Evento personalizado"}</span>
          <span className="pick__meta">{custom ? `${custom.categories.length} categorias` : "Monte suas categorias"}</span>
        </label>
      </div>
      {custom && (
        <button type="button" className="linkbtn" onClick={() => setEditing(true)}>
          Editar evento personalizado
        </button>
      )}
      {editing && (
        <EventEditor
          initial={custom}
          catalog={catalog}
          onClose={() => setEditing(false)}
          onSave={(ev) => {
            onChange({ kind: "custom", event: ev });
            setEditing(false);
          }}
        />
      )}
    </fieldset>
  );
}
