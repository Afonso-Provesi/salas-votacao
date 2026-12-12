import { z } from "zod";
import { LIMITS, SCHEMA_VERSION } from "./constants.js";
import type { CategoryDef, EventDef, NomineeDef } from "./event.js";
import { zodErrors, type ParseResult } from "./event.js";
import { boundedLevenshtein, normalizeText } from "./text.js";

/**
 * Cédula portátil (import/export). Identificadores estáveis são a chave
 * primária; nomes são opcionais e servem apenas de fallback assistido.
 */
export const ballotEntrySchema = z
  .object({
    category_id: z.string().max(LIMITS.ID_MAX_LEN).optional(),
    nominee_id: z.string().max(LIMITS.ID_MAX_LEN).optional(),
    category_name: z.string().max(LIMITS.NAME_MAX_LEN).optional(),
    nominee_name: z.string().max(LIMITS.NAME_MAX_LEN).optional(),
  })
  .refine((e) => (e.category_id || e.category_name) && (e.nominee_id || e.nominee_name), {
    message: "cada voto precisa de categoria e indicado (id ou nome)",
  });

export const ballotSchema = z.object({
  schema_version: z.literal(SCHEMA_VERSION),
  kind: z.literal("ballot"),
  event_id: z.string().max(LIMITS.ID_MAX_LEN),
  event_version: z.number().int().min(1).optional(),
  player_name: z.string().max(LIMITS.PLAYER_NAME_MAX_LEN * 2).optional(),
  exported_at: z.string().max(40).optional(),
  votes: z.array(ballotEntrySchema).max(LIMITS.CATEGORIES_MAX * 2),
});

export type BallotEntry = z.infer<typeof ballotEntrySchema>;
export type BallotFile = z.infer<typeof ballotSchema>;

export function parseBallotJson(text: string): ParseResult<BallotFile> {
  if (new TextEncoder().encode(text).length > LIMITS.BALLOT_JSON_MAX_BYTES) {
    return { ok: false, errors: [`JSON maior que ${LIMITS.BALLOT_JSON_MAX_BYTES / 1024} KB`] };
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, errors: ["JSON inválido"] };
  }
  const r = ballotSchema.safeParse(raw);
  return r.success ? { ok: true, value: r.data } : { ok: false, errors: zodErrors(r.error) };
}

/** Exporta votos atuais do jogador (inclui nomes para legibilidade e fallback). */
export function exportBallot(
  event: EventDef,
  votes: Record<string, string>,
  playerName?: string,
): BallotFile {
  const entries: BallotEntry[] = [];
  for (const cat of event.categories) {
    const nomineeId = votes[cat.id];
    if (!nomineeId) continue;
    const nom = cat.nominees.find((n) => n.id === nomineeId);
    if (!nom) continue;
    entries.push({
      category_id: cat.id,
      nominee_id: nom.id,
      category_name: cat.name,
      nominee_name: nom.name,
    });
  }
  return {
    schema_version: SCHEMA_VERSION,
    kind: "ballot",
    event_id: event.id,
    event_version: event.event_version,
    player_name: playerName,
    exported_at: new Date().toISOString(),
    votes: entries,
  };
}

// ---------------------------------------------------------------------------
// Vinculação (matching)
// ---------------------------------------------------------------------------

export type MatchMethod = "id" | "name_exact" | "alias" | "name_fuzzy";

export interface MatchedVote {
  category_id: string;
  nominee_id: string;
  category_method: MatchMethod;
  nominee_method: MatchMethod;
  /** Rótulos para exibir no relatório. */
  category_name: string;
  nominee_name: string;
  /** true quando algum lado foi resolvido por fuzzy: o usuário deve conferir. */
  needs_review: boolean;
}

export interface UnmatchedVote {
  entry: BallotEntry;
  reason: "category_not_found" | "nominee_not_found" | "duplicate_category" | "ambiguous";
}

export type CompatibilityStatus = "full" | "partial" | "invalid";

export interface BallotMatchReport {
  status: CompatibilityStatus;
  event_mismatch: boolean;
  version_mismatch: boolean;
  matched: MatchedVote[];
  unmatched: UnmatchedVote[];
  /** Categorias do evento sem voto após a importação. */
  missing_category_ids: string[];
  total_entries: number;
}

interface Named {
  id: string;
  name: string;
  aliases: string[];
}

function resolve<T extends Named>(
  items: readonly T[],
  id: string | undefined,
  name: string | undefined,
): { item: T; method: MatchMethod } | { error: "not_found" | "ambiguous" } {
  if (id) {
    const byId = items.find((i) => i.id === id);
    if (byId) return { item: byId, method: "id" };
  }
  if (!name && id) name = id.replace(/-/g, " "); // ids costumam ser slugs do nome
  if (!name) return { error: "not_found" };
  const q = normalizeText(name);
  if (!q) return { error: "not_found" };

  const exact = items.filter((i) => normalizeText(i.name) === q);
  if (exact.length === 1) return { item: exact[0]!, method: "name_exact" };
  if (exact.length > 1) return { error: "ambiguous" };

  const alias = items.filter((i) => i.aliases.some((a) => normalizeText(a) === q));
  if (alias.length === 1) return { item: alias[0]!, method: "alias" };
  if (alias.length > 1) return { error: "ambiguous" };

  // Fuzzy: tolerância proporcional ao tamanho (máx. 3 edições) + contenção.
  const maxDist = Math.min(3, Math.floor(q.length / 5));
  const scored = items
    .map((i) => {
      const candidates = [i.name, ...i.aliases].map(normalizeText);
      let best = Infinity;
      for (const c of candidates) {
        const d = boundedLevenshtein(q, c, maxDist);
        if (d < best) best = d;
        if (q.length >= 4 && (c.startsWith(q) || q.startsWith(c)) && c.length >= 4) best = Math.min(best, 1);
      }
      return { i, d: best };
    })
    .filter((s) => s.d <= Math.max(maxDist, 1))
    .sort((a, b) => a.d - b.d);
  if (scored.length === 0) return { error: "not_found" };
  if (scored.length > 1 && scored[0]!.d === scored[1]!.d) return { error: "ambiguous" };
  return { item: scored[0]!.i, method: "name_fuzzy" };
}

export function matchBallot(event: EventDef, ballot: BallotFile): BallotMatchReport {
  const matched: MatchedVote[] = [];
  const unmatched: UnmatchedVote[] = [];
  const used = new Set<string>();

  for (const entry of ballot.votes) {
    const c = resolve<CategoryDef>(event.categories, entry.category_id, entry.category_name);
    if ("error" in c) {
      unmatched.push({ entry, reason: c.error === "ambiguous" ? "ambiguous" : "category_not_found" });
      continue;
    }
    if (used.has(c.item.id)) {
      unmatched.push({ entry, reason: "duplicate_category" });
      continue;
    }
    const n = resolve<NomineeDef>(c.item.nominees, entry.nominee_id, entry.nominee_name);
    if ("error" in n) {
      unmatched.push({ entry, reason: n.error === "ambiguous" ? "ambiguous" : "nominee_not_found" });
      continue;
    }
    used.add(c.item.id);
    matched.push({
      category_id: c.item.id,
      nominee_id: n.item.id,
      category_method: c.method,
      nominee_method: n.method,
      category_name: c.item.name,
      nominee_name: n.item.name,
      needs_review: c.method === "name_fuzzy" || n.method === "name_fuzzy",
    });
  }

  const missing = event.categories.filter((c) => !used.has(c.id)).map((c) => c.id);
  let status: CompatibilityStatus;
  if (matched.length === 0) status = "invalid";
  else if (unmatched.length === 0 && matched.every((m) => !m.needs_review)) status = "full";
  else status = "partial";

  return {
    status,
    event_mismatch: ballot.event_id !== event.id,
    version_mismatch: ballot.event_version !== undefined && ballot.event_version !== event.event_version,
    matched,
    unmatched,
    missing_category_ids: missing,
    total_entries: ballot.votes.length,
  };
}
