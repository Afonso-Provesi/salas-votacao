import { useEffect, useRef, useState } from "react";
import { ROOM_CODE_REGEX } from "@salas/shared";
import { Notices, WakingBanner } from "./components/Notices";
import { describeFailure } from "./lib/errors";
import { roomStore, sessions, useRoomState } from "./realtime/store";
import { Home } from "./screens/Home";
import { Room } from "./screens/Room";

function readCodeFromUrl(): string {
  try {
    const raw = new URLSearchParams(window.location.search).get("sala") ?? "";
    return raw.trim().toUpperCase();
  } catch {
    return "";
  }
}

function setUrlCode(code: string | null): void {
  try {
    const url = new URL(window.location.href);
    if (code) url.searchParams.set("sala", code);
    else url.searchParams.delete("sala");
    if (url.toString() !== window.location.href) window.history.replaceState(null, "", url.toString());
  } catch {
    /* ignora */
  }
}

export function App() {
  const state = useRoomState();
  const [urlCode, setUrlCodeState] = useState(readCodeFromUrl);
  const [resuming, setResuming] = useState(() => {
    const c = readCodeFromUrl();
    return ROOM_CODE_REGEX.test(c) && sessions.get(c) !== null;
  });
  const booted = useRef(false);

  // F5 / link com sessão salva: retoma automaticamente.
  useEffect(() => {
    if (booted.current) return;
    booted.current = true;
    if (!resuming) return;
    void roomStore.resume(urlCode).then((r) => {
      setResuming(false);
      if (r && !r.ok) roomStore.notify("error", describeFailure(r));
    });
  }, [resuming, urlCode]);

  // Mantém ?sala=CODIGO na URL enquanto estiver numa sala.
  const code = state.snapshot?.code ?? null;
  const wasInRoom = useRef(false);
  useEffect(() => {
    if (code) {
      setUrlCode(code);
      setUrlCodeState(code);
      wasInRoom.current = true;
    } else if (wasInRoom.current) {
      wasInRoom.current = false;
      setUrlCode(null);
      setUrlCodeState("");
    }
  }, [code]);

  useEffect(() => {
    document.title = state.snapshot ? `Sala ${state.snapshot.code} | Salas de Votação` : "Salas de Votação";
  }, [state.snapshot?.code]);

  return (
    <>
      <a className="skip" href="#conteudo">
        Pular para o conteúdo
      </a>
      <WakingBanner />
      <Notices />
      <div id="conteudo">
        {state.snapshot && state.session ? (
          <Room snap={state.snapshot} status={state.status} myName={state.session.name} />
        ) : resuming ? (
          <main className="home home--loading" aria-busy="true">
            <p className="muted">Voltando para a sala {urlCode}…</p>
          </main>
        ) : (
          <Home initialCode={urlCode} />
        )}
      </div>
    </>
  );
}
