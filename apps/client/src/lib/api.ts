import { parseEvent, type EventDef, type EventSummary } from "@salas/shared";
import { SERVER_URL } from "../config";

async function getJson(path: string, signal?: AbortSignal): Promise<unknown> {
  const res = await fetch(`${SERVER_URL}${path}`, { signal, headers: { accept: "application/json" } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

export async function fetchCatalog(signal?: AbortSignal): Promise<EventSummary[]> {
  const data = await getJson("/api/catalog", signal);
  if (!Array.isArray(data)) throw new Error("Resposta inesperada do catálogo");
  return data.filter(
    (e): e is EventSummary => !!e && typeof e === "object" && typeof (e as EventSummary).id === "string" && typeof (e as EventSummary).name === "string",
  );
}

export async function fetchCatalogEvent(id: string, signal?: AbortSignal): Promise<EventDef> {
  const data = await getJson(`/api/catalog/${encodeURIComponent(id)}`, signal);
  const r = parseEvent(data);
  if (!r.ok) throw new Error(r.errors.join("; "));
  return r.value;
}
