import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { loadCatalog } from "../src/catalog.js";
import { configureLogger } from "../src/logger.js";
import { rawEventA, rawEventB } from "./fixtures.js";

configureLogger({ silent: true });
const dir = mkdtempSync(join(tmpdir(), "catalog-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("catálogo", () => {
  it("carrega todos os .json válidos, força official=true e ignora inválidos", () => {
    writeFileSync(join(dir, "a.json"), JSON.stringify({ ...rawEventA, official: false }));
    writeFileSync(join(dir, "b.json"), JSON.stringify(rawEventB));
    writeFileSync(join(dir, "bad.json"), "{nope");
    writeFileSync(join(dir, "invalid.json"), JSON.stringify({ schema_version: 1 }));
    writeFileSync(join(dir, "readme.txt"), "x");
    const c = loadCatalog(dir);
    expect(c.size()).toBe(2);
    expect(c.get("fixture-awards")?.official).toBe(true);
    expect(c.list().map((s) => s.id).sort()).toEqual(["fixture-awards", "fixture-b"]);
    expect(c.list()[0]).toHaveProperty("categories_count");
  });

  it("pasta vazia/inexistente => catálogo vazio", () => {
    expect(loadCatalog(join(dir, "missing")).size()).toBe(0);
  });
});
