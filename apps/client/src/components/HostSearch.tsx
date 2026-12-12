import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { EventDef } from "@salas/shared";
import { buildSearchIndex, searchCategories } from "../lib/search";
import { Icon } from "./Icon";

interface Props {
  event: EventDef;
  statusOf: (categoryId: string) => string;
  onFocusCategory: (categoryId: string) => void;
}

function isTypingTarget(t: EventTarget | null): boolean {
  if (!(t instanceof HTMLElement)) return false;
  return t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName);
}

export function HostSearch({ event, statusOf, onFocusCategory }: Props) {
  // índice construído uma vez por evento
  const index = useMemo(() => buildSearchIndex(event), [event]);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listId = useId();
  const hits = useMemo(() => searchCategories(index, query), [index, query]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "/" && !isTypingTarget(e.target) && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        inputRef.current?.focus();
        inputRef.current?.select();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  const choose = (id: string) => {
    onFocusCategory(id);
    setQuery("");
    setActive(0);
  };

  return (
    <div className="hsearch">
      <label className="hsearch__box">
        <Icon name="search" />
        <span className="sr-only">Buscar categoria ou indicado</span>
        <input
          ref={inputRef}
          type="search"
          role="combobox"
          aria-expanded={hits.length > 0}
          aria-controls={listId}
          aria-activedescendant={hits[active] ? `${listId}-${active}` : undefined}
          aria-autocomplete="list"
          placeholder="Buscar categoria ou jogo"
          value={query}
          autoComplete="off"
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setActive((a) => Math.min(a + 1, hits.length - 1));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setActive((a) => Math.max(a - 1, 0));
            } else if (e.key === "Enter") {
              const hit = hits[active];
              if (hit) {
                e.preventDefault();
                choose(hit.category.id);
              }
            } else if (e.key === "Escape") {
              setQuery("");
            }
          }}
        />
        <kbd className="hsearch__kbd" aria-hidden="true">
          /
        </kbd>
      </label>
      {query.trim() !== "" && (
        <ul className="hsearch__results" id={listId} role="listbox" aria-label="Resultados">
          {hits.length === 0 && <li className="hsearch__empty">Nada encontrado para “{query}”.</li>}
          {hits.map((h, i) => (
            <li
              key={h.category.id}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              className={`hsearch__hit${i === active ? " is-active" : ""}`}
              onMouseEnter={() => setActive(i)}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => choose(h.category.id)}
            >
              <span className="hsearch__name">{h.category.name}</span>
              <span className="hsearch__meta">
                {h.nominees.length > 0 ? `Concorre: ${h.nominees.join(", ")}` : statusOf(h.category.id)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
