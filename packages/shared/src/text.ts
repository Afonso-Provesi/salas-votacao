/**
 * Normalização textual usada em: busca fuzzy, vinculação de cédulas por nome
 * (fallback) e deduplicação de nomes de jogadores.
 *
 * "Pokémon Legends: Z-A" -> "pokemon legends z a"
 */
export function normalizeText(input: string): string {
  return input
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "") // remove diacríticos
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ") // pontuação/símbolos viram espaço
    .trim()
    .replace(/\s+/g, " ");
}

/** Remove caracteres de controle e espaços repetidos; não faz escape HTML (React já escapa). */
export function sanitizeDisplayText(input: string): string {
  return input
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Gera um slug estável a partir de um nome (para eventos criados pelo usuário). */
export function slugify(input: string, maxLen = 64): string {
  const s = normalizeText(input).replace(/ /g, "-").slice(0, maxLen).replace(/-+$/g, "");
  return s || "item";
}

/** Distância de Levenshtein limitada (retorna max+1 se exceder). */
export function boundedLevenshtein(a: string, b: string, max: number): number {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = new Array<number>(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;
  for (let i = 1; i <= a.length; i++) {
    const cur = new Array<number>(b.length + 1);
    cur[0] = i;
    let rowMin = cur[0];
    for (let j = 1; j <= b.length; j++) {
      const cost = a.charCodeAt(i - 1) === b.charCodeAt(j - 1) ? 0 : 1;
      cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + cost);
      if (cur[j]! < rowMin) rowMin = cur[j]!;
    }
    if (rowMin > max) return max + 1;
    prev = cur;
  }
  return prev[b.length]!;
}

/** Iniciais para avatar/fallback de imagem. */
export function initials(name: string): string {
  const parts = sanitizeDisplayText(name).split(" ").filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return (parts[0]![0]! + parts[parts.length - 1]![0]!).toUpperCase();
}
