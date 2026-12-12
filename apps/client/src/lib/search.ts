import Fuse, { type FuseResult, type IFuseOptions } from "fuse.js";
import { normalizeText, type CategoryDef, type EventDef } from "@salas/shared";

interface SearchDoc {
  category: CategoryDef;
  name: string;
  aliases: string[];
  nominees: string[];
  nomineeAliases: string[];
  /** nominee name normalizado -> nome original, para destacar onde concorre */
  nomineeLabels: string[];
  nomineeAliasOwner: string[];
}

export interface SearchHit {
  category: CategoryDef;
  /** Indicados cujo nome/apelido casou com a busca. */
  nominees: string[];
  score: number;
}

const OPTIONS: IFuseOptions<SearchDoc> = {
  keys: [
    { name: "name", weight: 3 },
    { name: "aliases", weight: 3 },
    { name: "nominees", weight: 1.5 },
    { name: "nomineeAliases", weight: 1.5 },
  ],
  threshold: 0.35,
  ignoreLocation: true,
  includeScore: true,
  includeMatches: true,
  minMatchCharLength: 2,
};

export function buildSearchIndex(event: EventDef): Fuse<SearchDoc> {
  const docs: SearchDoc[] = event.categories.map((c) => {
    const nomineeAliases: string[] = [];
    const nomineeAliasOwner: string[] = [];
    for (const n of c.nominees) {
      for (const a of n.aliases) {
        nomineeAliases.push(normalizeText(a));
        nomineeAliasOwner.push(n.name);
      }
    }
    return {
      category: c,
      name: normalizeText(c.name),
      aliases: c.aliases.map(normalizeText),
      nominees: c.nominees.map((n) => normalizeText(n.name)),
      nomineeLabels: c.nominees.map((n) => n.name),
      nomineeAliases,
      nomineeAliasOwner,
    };
  });
  return new Fuse(docs, OPTIONS);
}

function hitFrom(r: FuseResult<SearchDoc>): SearchHit {
  const names = new Set<string>();
  for (const m of r.matches ?? []) {
    if (m.refIndex === undefined) continue;
    if (m.key === "nominees") {
      const label = r.item.nomineeLabels[m.refIndex];
      if (label) names.add(label);
    } else if (m.key === "nomineeAliases") {
      const label = r.item.nomineeAliasOwner[m.refIndex];
      if (label) names.add(label);
    }
  }
  return { category: r.item.category, nominees: [...names], score: r.score ?? 1 };
}

export function searchCategories(index: Fuse<SearchDoc>, query: string, limit = 8): SearchHit[] {
  const q = normalizeText(query);
  if (!q) return [];
  return index.search(q, { limit }).map(hitFrom);
}
