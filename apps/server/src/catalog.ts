import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseEvent, summarizeEvent, type EventDef, type EventSummary } from "@salas/shared";
import { log } from "./logger.js";

export interface Catalog {
  dir: string | null;
  list(): EventSummary[];
  get(id: string): EventDef | undefined;
  size(): number;
}

const MAX_CATALOG_FILE_BYTES = 2 * 1024 * 1024;

function isDir(p: string): boolean {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
}

function findUp(start: string, rel: string): string | null {
  let dir = resolve(start);
  for (;;) {
    const candidate = join(dir, rel);
    if (isDir(candidate)) return candidate;
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

/**
 * Ordem: CATALOG_DIR > packages/shared/catalog (subindo a partir do módulo e do cwd)
 * > dist/catalog (cópia feita no build).
 */
export function resolveCatalogDir(explicit?: string): string | null {
  if (explicit) return resolve(explicit);
  const moduleDir = dirname(fileURLToPath(import.meta.url));
  return (
    findUp(moduleDir, "packages/shared/catalog") ??
    findUp(process.cwd(), "packages/shared/catalog") ??
    (isDir(join(moduleDir, "catalog")) ? join(moduleDir, "catalog") : null)
  );
}

export function createCatalog(events: EventDef[], dir: string | null = null): Catalog {
  const byId = new Map<string, EventDef>();
  for (const ev of events) {
    const prev = byId.get(ev.id);
    if (prev && prev.event_version >= ev.event_version) {
      log.warn("catalog_duplicate_id", { id: ev.id });
      continue;
    }
    byId.set(ev.id, ev);
  }
  const summaries = [...byId.values()].map(summarizeEvent).sort((a, b) => a.name.localeCompare(b.name));
  return {
    dir,
    list: () => summaries,
    get: (id) => byId.get(id),
    size: () => byId.size,
  };
}

export function loadCatalog(explicitDir?: string): Catalog {
  const dir = resolveCatalogDir(explicitDir);
  const events: EventDef[] = [];
  if (!dir || !existsSync(dir)) {
    log.warn("catalog_dir_missing", { dir });
    return createCatalog(events, null);
  }
  const files = readdirSync(dir).filter((f) => f.endsWith(".json")).sort();
  for (const file of files) {
    const path = join(dir, file);
    try {
      if (statSync(path).size > MAX_CATALOG_FILE_BYTES) throw new Error("arquivo grande demais");
      const raw: unknown = JSON.parse(readFileSync(path, "utf8"));
      const r = parseEvent(raw);
      if (!r.ok) {
        log.error("catalog_invalid_event", { file, errors: r.errors });
        continue;
      }
      events.push({ ...r.value, official: true });
    } catch (err) {
      log.error("catalog_load_failed", { file, err });
    }
  }
  const catalog = createCatalog(events, dir);
  log.info("catalog_loaded", { dir, events: catalog.size(), files: files.length });
  return catalog;
}
