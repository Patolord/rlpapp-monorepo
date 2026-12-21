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
import type { MutationCtx } from "./component/_generated/server";
import schema from "./component/schema";

declare global {
  interface ImportMeta {
    /** Do Vite (o vitest transforma na hora). */
    glob(pattern: string | string[]): Record<string, () => Promise<unknown>>;
  }
}

const modules = import.meta.glob(["./component/**/*.ts", "!./component/**/*.d.ts"]);

export function register<Schema extends SchemaDefinition<GenericSchema, boolean>>(
  t: TestConvex<Schema>,
  name = "ponto"
): void {
  t.registerComponent(name, schema, modules);
}



type RunInComponent = {
  runInComponent: <T>(componentPath: string, handler: (ctx: MutationCtx) => Promise<T>) => Promise<T>;
};

/**
 * Roda `handler` dentro do componente (o `t.run` do convex-test roda no app):
 * para os testes lerem ou mexerem nas tabelas do ponto.
 */
export async function runInPonto<T>(
  t: unknown,
  handler: (ctx: MutationCtx) => Promise<T>,
  name = "ponto"
): Promise<T> {
  return await (t as RunInComponent).runInComponent(name, handler);
}

export default { register, runInPonto, schema, modules };
