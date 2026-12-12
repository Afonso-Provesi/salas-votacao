import { useMemo, useState } from "react";
import {
  LIMITS,
  exportBallot,
  matchBallot,
  parseBallotJson,
  slugify,
  type BallotMatchReport,
  type ImportVotesAck,
  type MatchMethod,
  type RoomSnapshot,
  type UnmatchedVote,
} from "@salas/shared";
import { downloadJson, readTextFile } from "../lib/download";
import { describeFailure, errorMessage } from "../lib/errors";
import { roomStore } from "../realtime/store";
import { Modal } from "./Modal";

const METHOD_LABEL: Record<MatchMethod, string> = {
  id: "id",
  name_exact: "nome",
  alias: "apelido",
  name_fuzzy: "aproximado",
};
const METHOD_RANK: Record<MatchMethod, number> = { id: 0, name_exact: 1, alias: 2, name_fuzzy: 3 };

const UNMATCHED_LABEL: Record<UnmatchedVote["reason"], string> = {
  category_not_found: "categoria não encontrada neste evento",
  nominee_not_found: "indicado não encontrado nesta categoria",
  duplicate_category: "categoria repetida na cédula",
  ambiguous: "nome ambíguo, mais de uma opção possível",
};

const STATUS_LABEL: Record<BallotMatchReport["status"], string> = {
  full: "Compatível total",
  partial: "Compatível parcial",
  invalid: "Cédula inválida",
};

export function BallotTools({ snap, myName }: { snap: RoomSnapshot; myName: string }) {
  const [importing, setImporting] = useState(false);
  const hasVotes = Object.keys(snap.you.votes).length > 0;

  const exportNow = () => {
    const file = exportBallot(snap.event, snap.you.votes, myName);
    downloadJson(`cedula-${slugify(snap.event.name)}-${slugify(myName)}.json`, file);
  };

  return (
    <div className="ballot__tools">
      <button type="button" className="btn btn--ghost btn--sm" onClick={exportNow} disabled={!hasVotes}>
        Exportar cédula
      </button>
      <button type="button" className="btn btn--ghost btn--sm" onClick={() => setImporting(true)}>
        Importar cédula
      </button>
      {importing && <BallotImportModal snap={snap} onClose={() => setImporting(false)} />}
    </div>
  );
}

function BallotImportModal({ snap, onClose }: { snap: RoomSnapshot; onClose: () => void }) {
  const [text, setText] = useState("");
  const [errors, setErrors] = useState<string[]>([]);
  const [report, setReport] = useState<BallotMatchReport | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ImportVotesAck | null>(null);
  const [sendError, setSendError] = useState<string | null>(null);

  const catName = useMemo(() => new Map(snap.event.categories.map((c) => [c.id, c.name])), [snap.event]);

  const analyze = (raw: string) => {
    setResult(null);
    setSendError(null);
    const parsed = parseBallotJson(raw);
    if (!parsed.ok) {
      setErrors(parsed.errors);
      setReport(null);
      return;
    }
    setErrors([]);
    setReport(matchBallot(snap.event, parsed.value));
  };

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      const t = await readTextFile(file, LIMITS.BALLOT_JSON_MAX_BYTES);
      setText(t);
      analyze(t);
    } catch (e) {
      setErrors([e instanceof Error ? e.message : "Não foi possível ler o arquivo"]);
    }
  };

  const importable = report?.matched.filter((m) => snap.revealed[m.category_id] === undefined) ?? [];
  const ignored = report?.matched.filter((m) => snap.revealed[m.category_id] !== undefined) ?? [];
  const missing = report?.missing_category_ids.filter((id) => snap.revealed[id] === undefined) ?? [];

  const confirm = async () => {
    setBusy(true);
    setSendError(null);
    const r = await roomStore.importVotes(importable.map((m) => ({ category_id: m.category_id, nominee_id: m.nominee_id })));
    setBusy(false);
    if (r.ok) setResult(r);
    else setSendError(describeFailure(r));
  };

  const footer = result ? (
    <button type="button" className="btn btn--gold" onClick={onClose}>
      Fechar
    </button>
  ) : report ? (
    <>
      <button type="button" className="btn btn--ghost" onClick={() => setReport(null)}>
        Escolher outro arquivo
      </button>
      <button type="button" className="btn btn--gold" disabled={busy || importable.length === 0} onClick={confirm}>
        {busy ? "Importando…" : `Importar ${importable.length} ${importable.length === 1 ? "voto" : "votos"}`}
      </button>
    </>
  ) : (
    <button type="button" className="btn btn--gold" disabled={!text.trim()} onClick={() => analyze(text)}>
      Analisar cédula
    </button>
  );

  return (
    <Modal title="Importar cédula" onClose={onClose} footer={footer} wide>
      {result ? (
        <div className="report" role="status">
          <p className="report__status report__status--full">
            {result.applied} {result.applied === 1 ? "voto importado" : "votos importados"}.
          </p>
          {result.rejected.length > 0 && (
            <>
              <h3>Recusados pelo servidor</h3>
              <ul className="report__list">
                {result.rejected.map((r) => (
                  <li key={r.category_id}>
                    <strong>{catName.get(r.category_id) ?? r.category_id}</strong>: {errorMessage(r.reason)}
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      ) : report ? (
        <div className="report">
          <p className={`report__status report__status--${report.status}`}>{STATUS_LABEL[report.status]}</p>
          {report.event_mismatch && (
            <p className="warn">Esta cédula foi feita para outro evento. Votos foram vinculados por nome: confira.</p>
          )}
          {!report.event_mismatch && report.version_mismatch && (
            <p className="warn">A cédula é de outra versão deste evento. Alguns indicados podem ter mudado.</p>
          )}

          <h3>Votos que serão importados ({importable.length})</h3>
          {importable.length === 0 ? (
            <p className="muted">Nenhum voto pode ser importado.</p>
          ) : (
            <ul className="report__list">
              {importable.map((m) => {
                const method =
                  METHOD_RANK[m.category_method] >= METHOD_RANK[m.nominee_method] ? m.category_method : m.nominee_method;
                return (
                  <li key={m.category_id} className={m.needs_review ? "is-review" : undefined}>
                    <span>
                      <strong>{m.category_name}</strong>: {m.nominee_name}
                    </span>
                    <span className="tag">por {METHOD_LABEL[method]}</span>
                    {m.needs_review && <span className="tag tag--warn">confira</span>}
                  </li>
                );
              })}
            </ul>
          )}
          <p className="muted small">Votos atuais nessas categorias serão substituídos.</p>

          {ignored.length > 0 && (
            <>
              <h3>Ignorados: categoria já revelada ({ignored.length})</h3>
              <ul className="report__list report__list--dim">
                {ignored.map((m) => (
                  <li key={m.category_id}>
                    <strong>{m.category_name}</strong>: {m.nominee_name}
                  </li>
                ))}
              </ul>
            </>
          )}

          {report.unmatched.length > 0 && (
            <>
              <h3>Não vinculados ({report.unmatched.length})</h3>
              <ul className="report__list report__list--dim">
                {report.unmatched.map((u, i) => (
                  <li key={i}>
                    <strong>{u.entry.category_name ?? u.entry.category_id}</strong>
                    {": "}
                    {u.entry.nominee_name ?? u.entry.nominee_id} <span className="tag">{UNMATCHED_LABEL[u.reason]}</span>
                  </li>
                ))}
              </ul>
            </>
          )}

          {missing.length > 0 && (
            <>
              <h3>Ficarão sem voto da cédula ({missing.length})</h3>
              <p className="muted small">{missing.map((id) => catName.get(id) ?? id).join(", ")}</p>
            </>
          )}
          {sendError && (
            <p className="error" role="alert">
              {sendError}
            </p>
          )}
        </div>
      ) : (
        <div className="stack">
          <label className="field">
            <span className="field__label">Arquivo da cédula (.json)</span>
            <input type="file" accept="application/json,.json" onChange={(e) => void onFile(e.target.files?.[0])} />
          </label>
          <label className="field">
            <span className="field__label">Ou cole o conteúdo</span>
            <textarea rows={8} value={text} onChange={(e) => setText(e.target.value)} spellCheck={false} />
          </label>
          {errors.length > 0 && (
            <div className="error" role="alert">
              <p>Não foi possível ler a cédula:</p>
              <ul>
                {errors.map((e, i) => (
                  <li key={i}>{e}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}
