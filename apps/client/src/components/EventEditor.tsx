import { useState } from "react";
import { LIMITS, parseEventJson, slugify, type EventDef, type EventSummary } from "@salas/shared";
import { fetchCatalogEvent } from "../lib/api";
import { downloadJson, readTextFile } from "../lib/download";
import {
  draftFromEvent,
  draftToInput,
  emptyDraft,
  move,
  newCategory,
  newNominee,
  validateDraft,
  type DraftCategory,
  type DraftNominee,
  type EventDraft,
} from "../lib/eventDraft";
import { Icon } from "./Icon";
import { Modal } from "./Modal";

interface Props {
  initial?: EventDef | null;
  catalog: EventSummary[];
  onSave: (ev: EventDef) => void;
  onClose: () => void;
}

function isBadUrl(u: string): boolean {
  const t = u.trim();
  if (!t) return false;
  if (t.startsWith("/") && !t.startsWith("//")) return false;
  try {
    return new URL(t).protocol !== "https:";
  } catch {
    return true;
  }
}

export function EventEditor({ initial, catalog, onSave, onClose }: Props) {
  const [draft, setDraft] = useState<EventDraft>(() => (initial ? draftFromEvent(initial) : emptyDraft()));
  const [openCat, setOpenCat] = useState<string | null>(draft.categories[0]?.key ?? null);
  const [errors, setErrors] = useState<string[]>([]);
  const [importText, setImportText] = useState("");
  const [showImport, setShowImport] = useState(false);
  const [loadingClone, setLoadingClone] = useState(false);

  const edit = (fn: (d: EventDraft) => EventDraft) => setDraft((d) => ({ ...fn(d), dirty: true }));
  const patchCat = (key: string, patch: Partial<DraftCategory>) =>
    edit((d) => ({ ...d, categories: d.categories.map((c) => (c.key === key ? { ...c, ...patch } : c)) }));
  const patchNom = (catKey: string, nomKey: string, patch: Partial<DraftNominee>) =>
    edit((d) => ({
      ...d,
      categories: d.categories.map((c) =>
        c.key === catKey ? { ...c, nominees: c.nominees.map((n) => (n.key === nomKey ? { ...n, ...patch } : n)) } : c,
      ),
    }));

  const replaceDraft = (d: EventDraft) => {
    setDraft(d);
    setOpenCat(d.categories[0]?.key ?? null);
    setErrors([]);
  };

  const cloneFromCatalog = async (id: string) => {
    if (!id) return;
    setLoadingClone(true);
    try {
      replaceDraft(draftFromEvent(await fetchCatalogEvent(id)));
    } catch (e) {
      setErrors([`Não foi possível carregar o evento: ${e instanceof Error ? e.message : "erro"}`]);
    } finally {
      setLoadingClone(false);
    }
  };

  const importJson = (text: string) => {
    const r = parseEventJson(text);
    if (!r.ok) {
      setErrors(r.errors);
      return;
    }
    replaceDraft(draftFromEvent(r.value));
    setShowImport(false);
    setImportText("");
  };

  const exportJson = () => {
    const r = validateDraft(draft);
    if (!r.ok) {
      setErrors(r.errors);
      return;
    }
    downloadJson(`evento-${slugify(r.value.name)}.json`, draftToInput(draft));
  };

  const save = () => {
    const r = validateDraft(draft);
    if (!r.ok) {
      setErrors(r.errors);
      return;
    }
    onSave(r.value);
  };

  const canAddCat = draft.categories.length < LIMITS.CATEGORIES_MAX;

  return (
    <Modal
      title="Evento personalizado"
      onClose={onClose}
      wide
      footer={
        <>
          <button type="button" className="btn btn--ghost" onClick={exportJson}>
            Exportar JSON
          </button>
          <button type="button" className="btn btn--gold" onClick={save}>
            Usar este evento
          </button>
        </>
      }
    >
      <div className="editor">
        <div className="editor__sources">
          <button type="button" className="btn btn--sm btn--ghost" onClick={() => replaceDraft(emptyDraft())}>
            Começar do zero
          </button>
          <label className="editor__clone">
            <span className="sr-only">Partir de um evento do catálogo</span>
            <select value="" onChange={(e) => void cloneFromCatalog(e.target.value)} disabled={loadingClone || catalog.length === 0}>
              <option value="">{loadingClone ? "Carregando…" : "Partir de um evento do catálogo"}</option>
              {catalog.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                  {c.edition ? ` ${c.edition}` : ""}
                </option>
              ))}
            </select>
          </label>
          <button type="button" className="btn btn--sm btn--ghost" aria-expanded={showImport} onClick={() => setShowImport(!showImport)}>
            Importar JSON
          </button>
        </div>

        {showImport && (
          <div className="editor__import">
            <label className="field">
              <span className="field__label">Arquivo (.json)</span>
              <input
                type="file"
                accept="application/json,.json"
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  if (!f) return;
                  try {
                    importJson(await readTextFile(f, LIMITS.EVENT_JSON_MAX_BYTES));
                  } catch (err) {
                    setErrors([err instanceof Error ? err.message : "Falha ao ler arquivo"]);
                  }
                }}
              />
            </label>
            <label className="field">
              <span className="field__label">Ou cole o JSON</span>
              <textarea rows={6} spellCheck={false} value={importText} onChange={(e) => setImportText(e.target.value)} />
            </label>
            <button type="button" className="btn btn--sm btn--gold" disabled={!importText.trim()} onClick={() => importJson(importText)}>
              Carregar JSON
            </button>
          </div>
        )}

        {errors.length > 0 && (
          <div className="error" role="alert">
            <p>Corrija antes de continuar:</p>
            <ul>
              {errors.map((e, i) => (
                <li key={i}>{e}</li>
              ))}
            </ul>
          </div>
        )}

        {draft.cloned && (
          <p className="muted small">
            Baseado em “{draft.name}” versão {draft.baseVersion}.
            {draft.dirty ? ` Ao salvar vira a versão ${draft.baseVersion + 1}.` : ""} Os ids existentes são mantidos para que
            cédulas antigas continuem compatíveis.
          </p>
        )}

        <div className="grid2">
          <label className="field">
            <span className="field__label">Nome do evento</span>
            <input
              value={draft.name}
              maxLength={LIMITS.NAME_MAX_LEN}
              onChange={(e) => edit((d) => ({ ...d, name: e.target.value }))}
              placeholder="Ex.: Prêmio da Galera 2026"
            />
          </label>
          <label className="field">
            <span className="field__label">Edição (opcional)</span>
            <input value={draft.edition} maxLength={40} onChange={(e) => edit((d) => ({ ...d, edition: e.target.value }))} />
          </label>
        </div>

        <h3 className="editor__h">
          Categorias <span className="muted">({draft.categories.length})</span>
        </h3>
        <ol className="ecats">
          {draft.categories.map((c, ci) => {
            const open = openCat === c.key;
            return (
              <li key={c.key} className={`ecat${open ? " is-open" : ""}`}>
                <div className="ecat__head">
                  <button type="button" className="ecat__toggle" aria-expanded={open} onClick={() => setOpenCat(open ? null : c.key)}>
                    {c.name || <span className="muted">Categoria sem nome</span>}
                    <span className="muted small"> {c.nominees.length} indicados</span>
                  </button>
                  <button
                    type="button"
                    className="btn btn--icon"
                    aria-label={`Subir ${c.name || "categoria"}`}
                    disabled={ci === 0}
                    onClick={() => edit((d) => ({ ...d, categories: move(d.categories, ci, ci - 1) }))}
                  >
                    <Icon name="up" />
                  </button>
                  <button
                    type="button"
                    className="btn btn--icon"
                    aria-label={`Descer ${c.name || "categoria"}`}
                    disabled={ci === draft.categories.length - 1}
                    onClick={() => edit((d) => ({ ...d, categories: move(d.categories, ci, ci + 1) }))}
                  >
                    <Icon name="down" />
                  </button>
                  <button
                    type="button"
                    className="btn btn--icon"
                    aria-label={`Remover ${c.name || "categoria"}`}
                    disabled={draft.categories.length <= 1}
                    onClick={() => edit((d) => ({ ...d, categories: d.categories.filter((x) => x.key !== c.key) }))}
                  >
                    <Icon name="trash" />
                  </button>
                </div>
                {open && (
                  <div className="ecat__body">
                    <div className="grid2">
                      <label className="field">
                        <span className="field__label">Nome da categoria</span>
                        <input value={c.name} maxLength={LIMITS.NAME_MAX_LEN} onChange={(e) => patchCat(c.key, { name: e.target.value })} />
                      </label>
                      <label className="field">
                        <span className="field__label">Apelidos para busca (separe com vírgula)</span>
                        <input
                          value={c.aliasesText}
                          onChange={(e) => patchCat(c.key, { aliasesText: e.target.value })}
                          placeholder="GOTY, Jogo do Ano"
                        />
                      </label>
                    </div>
                    <ul className="enoms">
                      {c.nominees.map((n, ni) => (
                        <li key={n.key} className="enom">
                          <div className="enom__fields">
                            <input
                              aria-label="Nome do indicado"
                              placeholder="Nome do indicado"
                              value={n.name}
                              maxLength={LIMITS.NAME_MAX_LEN}
                              onChange={(e) => patchNom(c.key, n.key, { name: e.target.value })}
                            />
                            <input
                              aria-label="Subtítulo"
                              placeholder="Subtítulo (estúdio, artista…)"
                              value={n.subtitle}
                              maxLength={LIMITS.NAME_MAX_LEN}
                              onChange={(e) => patchNom(c.key, n.key, { subtitle: e.target.value })}
                            />
                            <input
                              aria-label="Apelidos do indicado"
                              placeholder="Apelidos (vírgula)"
                              value={n.aliasesText}
                              onChange={(e) => patchNom(c.key, n.key, { aliasesText: e.target.value })}
                            />
                            <input
                              aria-label="URL da imagem"
                              placeholder="https://… imagem"
                              type="url"
                              inputMode="url"
                              value={n.image_url}
                              maxLength={LIMITS.URL_MAX_LEN}
                              aria-invalid={isBadUrl(n.image_url) || undefined}
                              onChange={(e) => patchNom(c.key, n.key, { image_url: e.target.value })}
                            />
                            {isBadUrl(n.image_url) && <span className="field__err">Use um link que comece com https://</span>}
                          </div>
                          <div className="enom__tools">
                            <button
                              type="button"
                              className="btn btn--icon"
                              aria-label={`Subir ${n.name || "indicado"}`}
                              disabled={ni === 0}
                              onClick={() => patchCat(c.key, { nominees: move(c.nominees, ni, ni - 1) })}
                            >
                              <Icon name="up" />
                            </button>
                            <button
                              type="button"
                              className="btn btn--icon"
                              aria-label={`Remover ${n.name || "indicado"}`}
                              disabled={c.nominees.length <= LIMITS.NOMINEES_PER_CATEGORY_MIN}
                              onClick={() => patchCat(c.key, { nominees: c.nominees.filter((x) => x.key !== n.key) })}
                            >
                              <Icon name="trash" />
                            </button>
                          </div>
                        </li>
                      ))}
                    </ul>
                    <button
                      type="button"
                      className="btn btn--sm btn--ghost"
                      disabled={c.nominees.length >= LIMITS.NOMINEES_PER_CATEGORY_MAX}
                      onClick={() => patchCat(c.key, { nominees: [...c.nominees, newNominee()] })}
                    >
                      <Icon name="plus" /> Adicionar indicado
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ol>
        <button
          type="button"
          className="btn btn--ghost"
          disabled={!canAddCat}
          onClick={() => {
            const c = newCategory();
            edit((d) => ({ ...d, categories: [...d.categories, c] }));
            setOpenCat(c.key);
          }}
        >
          <Icon name="plus" /> Adicionar categoria
        </button>
      </div>
    </Modal>
  );
}
