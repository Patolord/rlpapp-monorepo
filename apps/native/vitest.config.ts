import path from "node:path";
import { defineConfig } from "vitest/config";

// Só lógica pura de `lib/`: nada que importe react-native.
export default defineConfig({
  resolve: { alias: { "@": path.resolve(import.meta.dirname) } },
  test: { environment: "node", include: ["lib/**/*.test.ts"] },
});
