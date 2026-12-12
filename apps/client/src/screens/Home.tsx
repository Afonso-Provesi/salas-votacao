import { useState, type FormEvent } from "react";
import { LIMITS, ROOM_CODE_ALPHABET, ROOM_CODE_LENGTH, ROOM_CODE_REGEX, sanitizeDisplayText } from "@salas/shared";
import { EventPicker, choiceToSource, type EventChoice } from "../components/EventPicker";
import { describeFailure } from "../lib/errors";
import { useCatalog } from "../lib/useCatalog";
import { roomStore, sessions } from "../realtime/store";

const CODE_CHARS = new RegExp(`[^${ROOM_CODE_ALPHABET}]`, "g");

export function normalizeCode(v: string): string {
  return v
    .toUpperCase()
    .replace(CODE_CHARS, "")
    .slice(0, ROOM_CODE_LENGTH);
}

interface Props {
  initialCode: string;
}

export function Home({ initialCode }: Props) {
  const [tab, setTab] = useState<"join" | "create">("join");
  const lastName = sessions.lastName();
  const latest = sessions.latest();

  return (
    <main className="home">
      <header className="home__hero">
        <p className="home__mark" aria-hidden="true">
          <svg viewBox="0 0 64 64" width="44" height="44">
            <path d="M20 10h24v10a12 12 0 0 1-24 0zM29 32h6v10h-6zM21 44h22v8H21z" fill="currentColor" />
          </svg>
        </p>
        <h1 className="home__title">Salas de Votação</h1>
        <p className="home__lede">Aposte nos vencedores com a turma enquanto a premiação passa na TV. Cada categoria revelada mostra quem acertou.</p>
      </header>

      {latest && !initialCode && (
        <ResumeCard code={latest.code} name={latest.name} />
      )}

      <div className="home__card">
        <div className="seg" role="tablist" aria-label="Entrar ou criar">
          <button type="button" role="tab" aria-selected={tab === "join"} className="seg__btn" onClick={() => setTab("join")}>
            Entrar numa sala
          </button>
          <button type="button" role="tab" aria-selected={tab === "create"} className="seg__btn" onClick={() => setTab("create")}>
            Criar sala
          </button>
        </div>
        {tab === "join" ? <JoinForm initialCode={initialCode} lastName={lastName} /> : <CreateForm lastName={lastName} />}
      </div>
    </main>
  );
}

function ResumeCard({ code, name }: { code: string; name: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="resume">
      <span>
        Você estava na sala <strong className="code">{code}</strong> como {name}.
      </span>
      <button
        type="button"
        className="btn btn--gold btn--sm"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          const r = await roomStore.resume(code);
          setBusy(false);
          if (r && !r.ok) {
            setError(describeFailure(r));
            if (r.error === "room_not_found" || r.error === "session_invalid" || r.error === "banned") sessions.remove(code);
          }
        }}
      >
        {busy ? "Voltando…" : "Voltar para a sala"}
      </button>
      {error && (
        <p className="error small" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

function cleanName(n: string): string {
  return sanitizeDisplayText(n).slice(0, LIMITS.PLAYER_NAME_MAX_LEN);
}

function JoinForm({ initialCode, lastName }: { initialCode: string; lastName: string }) {
  const [code, setCode] = useState(normalizeCode(initialCode));
  const [name, setName] = useState(lastName);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [needsPassword, setNeedsPassword] = useState(false);

  const valid = ROOM_CODE_REGEX.test(code) && cleanName(name).length >= LIMITS.PLAYER_NAME_MIN_LEN;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!valid || busy) return;
    setBusy(true);
    setError(null);
    const r = await roomStore.joinRoom({ code, name: cleanName(name), ...(password ? { password } : {}) });
    setBusy(false);
    if (!r.ok) {
      setError(describeFailure(r));
      if (r.error === "wrong_password") setNeedsPassword(true);
    }
  };

  return (
    <form className="form" onSubmit={submit} noValidate>
      <label className="field">
        <span className="field__label">Código da sala</span>
        <input
          className="input--code"
          value={code}
          onChange={(e) => setCode(normalizeCode(e.target.value))}
          inputMode="text"
          autoCapitalize="characters"
          autoComplete="off"
          spellCheck={false}
          maxLength={ROOM_CODE_LENGTH}
          placeholder="ABC234"
          aria-describedby="code-hint"
          required
        />
        <span className="field__hint" id="code-hint">
          {ROOM_CODE_LENGTH} caracteres, está no link de convite.
        </span>
      </label>
      <label className="field">
        <span className="field__label">Seu nome</span>
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={LIMITS.PLAYER_NAME_MAX_LEN}
          autoComplete="nickname"
          required
        />
      </label>
      <label className="field">
        <span className="field__label">Senha {needsPassword ? "" : "(se a sala tiver)"}</span>
        <input
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          maxLength={LIMITS.PASSWORD_MAX_LEN}
          autoComplete="off"
          aria-invalid={needsPassword || undefined}
        />
      </label>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <button type="submit" className="btn btn--gold btn--lg" disabled={!valid || busy}>
        {busy ? "Entrando…" : "Entrar"}
      </button>
    </form>
  );
}

function CreateForm({ lastName }: { lastName: string }) {
  const [name, setName] = useState(lastName);
  const [password, setPassword] = useState("");
  const [maxPlayers, setMaxPlayers] = useState<number>(LIMITS.PLAYERS_PER_ROOM_DEFAULT);
  const [choice, setChoice] = useState<EventChoice>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { catalog, loading, error: catError, retry } = useCatalog();

  const effectiveChoice: EventChoice = choice ?? (catalog[0] ? { kind: "catalog", id: catalog[0].id } : null);
  const source = choiceToSource(effectiveChoice);
  const valid = cleanName(name).length >= 1 && source !== null;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!valid || !source || busy) return;
    setBusy(true);
    setError(null);
    const r = await roomStore.createRoom({
      name: cleanName(name),
      ...(password ? { password } : {}),
      max_players: Math.min(LIMITS.PLAYERS_PER_ROOM_MAX, Math.max(2, Math.round(maxPlayers) || LIMITS.PLAYERS_PER_ROOM_DEFAULT)),
      event: source,
    });
    setBusy(false);
    if (!r.ok) setError(describeFailure(r));
  };

  return (
    <form className="form" onSubmit={submit} noValidate>
      <label className="field">
        <span className="field__label">Seu nome</span>
        <input value={name} onChange={(e) => setName(e.target.value)} maxLength={LIMITS.PLAYER_NAME_MAX_LEN} autoComplete="nickname" required />
      </label>
      <div className="grid2">
        <label className="field">
          <span className="field__label">Senha (opcional)</span>
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} maxLength={LIMITS.PASSWORD_MAX_LEN} autoComplete="new-password" />
        </label>
        <label className="field">
          <span className="field__label">Máximo de pessoas</span>
          <input
            type="number"
            min={2}
            max={LIMITS.PLAYERS_PER_ROOM_MAX}
            value={maxPlayers}
            onChange={(e) => setMaxPlayers(Number(e.target.value))}
          />
        </label>
      </div>
      <EventPicker catalog={catalog} loading={loading} error={catError} onRetry={retry} value={effectiveChoice} onChange={setChoice} name="evento-criar" />
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <button type="submit" className="btn btn--gold btn--lg" disabled={!valid || busy}>
        {busy ? "Criando…" : "Criar sala"}
      </button>
    </form>
  );
}
