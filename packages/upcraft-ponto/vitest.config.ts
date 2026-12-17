import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Os testes do componente rodam as funções no convex-test (edge-runtime);
    // os da lógica pura não dependem do ambiente.
    environment: "edge-runtime",
    server: { deps: { inline: ["convex-test"] } },
    include: ["tests/**/*.test.ts"],
  },
});
