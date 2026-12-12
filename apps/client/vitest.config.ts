import { defineConfig } from "vitest/config";

// Ambiente padrão "node"; arquivos que precisam de DOM declaram
// `// @vitest-environment jsdom` no topo.
export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.test.ts", "src/**/*.test.tsx"],
  },
});
