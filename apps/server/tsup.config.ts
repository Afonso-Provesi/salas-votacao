import { cpSync, existsSync, mkdirSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "tsup";

const here = dirname(fileURLToPath(import.meta.url));
const catalogSrc = resolve(here, "../../packages/shared/catalog");
const catalogDst = resolve(here, "dist/catalog");

export default defineConfig({
  entry: ["src/index.ts"],
  format: ["esm"],
  target: "node20",
  platform: "node",
  outDir: "dist",
  clean: true,
  sourcemap: true,
  bundle: true,
  // O shared exporta TS fonte: precisa ser empacotado. Demais deps (socket.io, zod) ficam externas.
  noExternal: ["@salas/shared"],
  external: ["socket.io"],
  async onSuccess() {
    // Cópia de fallback do catálogo (para deploys que só levam dist/).
    mkdirSync(catalogDst, { recursive: true });
    if (!existsSync(catalogSrc)) return;
    for (const f of readdirSync(catalogSrc)) {
      if (f.endsWith(".json")) cpSync(join(catalogSrc, f), join(catalogDst, f));
    }
  },
});
