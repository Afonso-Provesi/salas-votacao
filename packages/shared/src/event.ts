import { z } from "zod";
import { ID_REGEX, LIMITS, SCHEMA_VERSION } from "./constants.js";
import { sanitizeDisplayText } from "./text.js";

const idSchema = z
  .string()
  .max(LIMITS.ID_MAX_LEN)
  .regex(ID_REGEX, "id deve ser slug: a-z, 0-9 e hífen");

const displayText = (max: number) =>
  z
    .string()
    .transform(sanitizeDisplayText)
    .pipe(z.string().min(1).max(max));

const aliasesSchema = z
  .array(displayText(LIMITS.ALIAS_MAX_LEN))
  .max(LIMITS.ALIASES_MAX)
  .default([]);

/** Só https (ou caminho relativo local "/images/..."); bloqueia javascript:, data:, http:. */
export const imageUrlSchema = z
  .string()
  .max(LIMITS.URL_MAX_LEN)
  .refine((u) => {
    if (u.startsWith("/") && !u.startsWith("//")) return true;
    try {
      const url = new URL(u);
      return url.protocol === "https:";
    } catch {
      return false;
    }
  }, "image_url deve ser https:// ou caminho relativo");

export const nomineeSchema = z.object({
  id: idSchema,
  name: displayText(LIMITS.NAME_MAX_LEN),
  /** Linha secundária (ex.: estúdio/publisher, artista). */
  subtitle: displayText(LIMITS.NAME_MAX_LEN).optional(),
  aliases: aliasesSchema,
  image_url: imageUrlSchema.optional(),
});

export const categorySchema = z
  .object({
    id: idSchema,
    name: displayText(LIMITS.NAME_MAX_LEN),
    aliases: aliasesSchema,
    /** Ordem original da transmissão; o host pode ignorá-la. */
    order: z.number().int().min(0).max(10_000),
    nominees: z
      .array(nomineeSchema)
      .min(LIMITS.NOMINEES_PER_CATEGORY_MIN)
      .max(LIMITS.NOMINEES_PER_CATEGORY_MAX),
  })
  .superRefine((cat, ctx) => {
    const seen = new Set<string>();
    for (const n of cat.nominees) {
      if (seen.has(n.id)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: `nominee id duplicado: ${n.id}` });
      }
      seen.add(n.id);
    }
  });

export const eventSchema = z
  .object({
    schema_version: z.literal(SCHEMA_VERSION),
    id: idSchema,
    event_version: z.number().int().min(1),
    name: displayText(LIMITS.NAME_MAX_LEN),
    edition: displayText(40).optional(),
    description: displayText(LIMITS.DESCRIPTION_MAX_LEN).optional(),
    locale: z.string().max(16).optional(),
    /** true para eventos do catálogo oficial do servidor. */
    official: z.boolean().default(false),
    categories: z.array(categorySchema).min(1).max(LIMITS.CATEGORIES_MAX),
  })
  .superRefine((ev, ctx) => {
    const seen = new Set<string>();
    for (const c of ev.categories) {
      if (seen.has(c.id)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: `category id duplicado: ${c.id}` });
      }
      seen.add(c.id);
    }
  });

export type NomineeDef = z.infer<typeof nomineeSchema>;
export type CategoryDef = z.infer<typeof categorySchema>;
export type EventDef = z.infer<typeof eventSchema>;
/** Entrada "crua" (antes de defaults/transformações). */
export type EventInput = z.input<typeof eventSchema>;

export interface EventSummary {
  id: string;
  name: string;
  edition?: string;
  event_version: number;
  categories_count: number;
  official: boolean;
}

export type ParseResult<T> = { ok: true; value: T } | { ok: false; errors: string[] };

function byteLength(s: string): number {
  return new TextEncoder().encode(s).length;
}

function zodErrors(err: z.ZodError): string[] {
  return err.issues.slice(0, 20).map((i) => `${i.path.join(".") || "(raiz)"}: ${i.message}`);
}

/** Valida um evento vindo de texto JSON (upload, colar) com limite de bytes. */
export function parseEventJson(text: string): ParseResult<EventDef> {
  if (byteLength(text) > LIMITS.EVENT_JSON_MAX_BYTES) {
    return { ok: false, errors: [`JSON maior que ${LIMITS.EVENT_JSON_MAX_BYTES / 1024} KB`] };
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, errors: ["JSON inválido"] };
  }
  return parseEvent(raw);
}

/** Valida um evento já desserializado (ex.: recebido via socket). */
export function parseEvent(raw: unknown): ParseResult<EventDef> {
  const r = eventSchema.safeParse(raw);
  return r.success ? { ok: true, value: r.data } : { ok: false, errors: zodErrors(r.error) };
}

export function summarizeEvent(ev: EventDef): EventSummary {
  return {
    id: ev.id,
    name: ev.name,
    edition: ev.edition,
    event_version: ev.event_version,
    categories_count: ev.categories.length,
    official: ev.official,
  };
}

/** Índice O(1) para lookups frequentes. */
export interface EventIndex {
  categories: Map<string, CategoryDef>;
  nominees: Map<string, Map<string, NomineeDef>>; // category_id -> nominee_id -> nominee
}

export function indexEvent(ev: EventDef): EventIndex {
  const categories = new Map<string, CategoryDef>();
  const nominees = new Map<string, Map<string, NomineeDef>>();
  for (const c of ev.categories) {
    categories.set(c.id, c);
    nominees.set(c.id, new Map(c.nominees.map((n) => [n.id, n])));
  }
  return { categories, nominees };
}

export function isValidVote(index: EventIndex, categoryId: string, nomineeId: string): boolean {
  return index.nominees.get(categoryId)?.has(nomineeId) ?? false;
}

export { zodErrors };
