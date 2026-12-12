/**
 * Valida todos os JSON do catálogo (ou os arquivos passados como argumento)
 * contra o schema oficial do app. Uso: npm run catalog:validate [arquivos...]
 */
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseEventJson } from "../src/index.js";

const catalogDir = resolve(dirname(fileURLToPath(import.meta.url)), "..", "catalog");
const files = process.argv.slice(2).length
  ? process.argv.slice(2).map((f) => resolve(f))
  : readdirSync(catalogDir).filter((f) => f.endsWith(".json")).map((f) => join(catalogDir, f));

let failed = 0;
const ids = new Map<string, string>();
for (const file of files) {
  const r = parseEventJson(readFileSync(file, "utf8"));
  if (!r.ok) {
    failed++;
    console.error(`✗ ${file}\n  ${r.errors.join("\n  ")}`);
    continue;
  }
  const dup = ids.get(r.value.id);
  if (dup) {
    failed++;
    console.error(`✗ ${file}: id "${r.value.id}" repetido (também em ${dup})`);
    continue;
  }
  ids.set(r.value.id, file);
  const nominees = r.value.categories.reduce((n, c) => n + c.nominees.length, 0);
  console.log(`✓ ${r.value.id} v${r.value.event_version}: ${r.value.categories.length} categorias, ${nominees} indicados`);
}
process.exit(failed ? 1 : 0);
