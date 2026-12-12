import { SCHEMA_VERSION, parseEvent, slugify, type EventDef, type EventInput, type ParseResult } from "@salas/shared";

export interface DraftNominee {
  key: string;
  id: string;
  /** id vindo de evento existente: preservado para compatibilidade de cédulas. */
  idLocked: boolean;
  name: string;
  subtitle: string;
  aliasesText: string;
  image_url: string;
}

export interface DraftCategory {
  key: string;
  id: string;
  idLocked: boolean;
  name: string;
  aliasesText: string;
  nominees: DraftNominee[];
}

export interface EventDraft {
  id: string;
  idLocked: boolean;
  name: string;
  edition: string;
  description: string;
  baseVersion: number;
  /** Partiu de um evento existente (catálogo/importado). */
  cloned: boolean;
  dirty: boolean;
  categories: DraftCategory[];
}

let keySeq = 0;
export const newKey = (): string => `k${++keySeq}-${Math.random().toString(36).slice(2, 7)}`;

export function newNominee(name = ""): DraftNominee {
  return { key: newKey(), id: "", idLocked: false, name, subtitle: "", aliasesText: "", image_url: "" };
}

export function newCategory(name = ""): DraftCategory {
  return { key: newKey(), id: "", idLocked: false, name, aliasesText: "", nominees: [newNominee(), newNominee()] };
}

export function emptyDraft(): EventDraft {
  return {
    id: "",
    idLocked: false,
    name: "",
    edition: "",
    description: "",
    baseVersion: 1,
    cloned: false,
    dirty: false,
    categories: [newCategory()],
  };
}

export function draftFromEvent(ev: EventDef): EventDraft {
  return {
    id: ev.id,
    idLocked: true,
    name: ev.name,
    edition: ev.edition ?? "",
    description: ev.description ?? "",
    baseVersion: ev.event_version,
    cloned: true,
    dirty: false,
    categories: [...ev.categories]
      .sort((a, b) => a.order - b.order)
      .map((c) => ({
        key: newKey(),
        id: c.id,
        idLocked: true,
        name: c.name,
        aliasesText: c.aliases.join(", "),
        nominees: c.nominees.map((n) => ({
          key: newKey(),
          id: n.id,
          idLocked: true,
          name: n.name,
          subtitle: n.subtitle ?? "",
          aliasesText: n.aliases.join(", "),
          image_url: n.image_url ?? "",
        })),
      })),
  };
}

export function splitAliases(text: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of text.split(/[,;\n]/)) {
    const a = raw.trim();
    if (!a || seen.has(a.toLowerCase())) continue;
    seen.add(a.toLowerCase());
    out.push(a);
  }
  return out;
}

export function uniqueSlug(base: string, used: Set<string>): string {
  const root = slugify(base || "item", 58);
  let id = root;
  for (let i = 2; used.has(id); i++) id = `${root}-${i}`;
  used.add(id);
  return id;
}

/** Converte o rascunho em EventInput com ids únicos e ordem = posição. */
export function draftToInput(d: EventDraft): EventInput {
  const catIds = new Set<string>();
  // ids travados reservam primeiro
  for (const c of d.categories) if (c.idLocked && c.id) catIds.add(c.id);
  const lockedSeen = new Set<string>();
  const categories = d.categories.map((c, index) => {
    let id: string;
    if (c.idLocked && c.id && !lockedSeen.has(c.id)) {
      id = c.id;
      lockedSeen.add(c.id);
    } else id = uniqueSlug(c.name, catIds);

    const nomIds = new Set<string>();
    for (const n of c.nominees) if (n.idLocked && n.id) nomIds.add(n.id);
    const nomLockedSeen = new Set<string>();
    const nominees = c.nominees.map((n) => {
      let nid: string;
      if (n.idLocked && n.id && !nomLockedSeen.has(n.id)) {
        nid = n.id;
        nomLockedSeen.add(n.id);
      } else nid = uniqueSlug(n.name, nomIds);
      return {
        id: nid,
        name: n.name,
        aliases: splitAliases(n.aliasesText),
        ...(n.subtitle.trim() ? { subtitle: n.subtitle } : {}),
        ...(n.image_url.trim() ? { image_url: n.image_url.trim() } : {}),
      };
    });
    return { id, name: c.name, aliases: splitAliases(c.aliasesText), order: index, nominees };
  });

  const version = d.cloned && d.dirty ? d.baseVersion + 1 : d.baseVersion;
  return {
    schema_version: SCHEMA_VERSION,
    id: d.idLocked && d.id ? d.id : slugify(d.name || "evento-personalizado"),
    event_version: version,
    name: d.name,
    ...(d.edition.trim() ? { edition: d.edition } : {}),
    ...(d.description.trim() ? { description: d.description } : {}),
    official: false,
    categories,
  };
}

export function validateDraft(d: EventDraft): ParseResult<EventDef> {
  return parseEvent(draftToInput(d));
}

export function move<T>(list: T[], from: number, to: number): T[] {
  if (to < 0 || to >= list.length || from === to) return list;
  const copy = [...list];
  const [item] = copy.splice(from, 1);
  copy.splice(to, 0, item!);
  return copy;
}
