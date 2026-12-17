/**
 * Registro do componente no `convex-test` do app que o instala:
 *
 * ```ts
 * import ponto from "@upcraft/ponto/test";
 * const t = convexTest(schema, modules);
 * ponto.register(t);
 * ```
 */

import type { TestConvex } from "convex-test";
import type { GenericSchema, SchemaDefinition } from "convex/server";
import schema from "./component/schema";

declare global {
  interface ImportMeta {
    /** Do Vite (o vitest transforma na hora). */
    glob(pattern: string | string[]): Record<string, () => Promise<unknown>>;
  }
}

const modules = import.meta.glob(["./component/**/*.ts", "!./component/**/*.d.ts"]);

export function register(t: TestConvex<SchemaDefinition<GenericSchema, boolean>>, name = "ponto"): void {
  t.registerComponent(name, schema, modules);
}

export default { register, schema, modules };
