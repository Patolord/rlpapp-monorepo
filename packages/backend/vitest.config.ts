import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "edge-runtime",
    // os componentes publicam o registro de teste como TypeScript com import.meta.glob
    server: {
      deps: { inline: ["convex-test", "@convex-dev/workflow", "@convex-dev/workpool"] },
    },
    include: ["tests/**/*.test.ts"],
    // O primeiro `t.fetch` de cada arquivo carrega http.ts e todo o grafo de
    // módulos; sob `turbo run lint check-types test` em paralelo isso passa
    // dos 5 s padrão do vitest.
    testTimeout: 20_000,
  },
});
