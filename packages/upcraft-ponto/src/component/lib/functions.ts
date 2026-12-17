import type { ObjectType, PropertyValidators, Validator, Infer } from "convex/values";
import { mutation, type MutationCtx as GeneratedMutationCtx, type QueryCtx } from "../_generated/server";
import { withEffects, withEffectsReturn, type MutationCtx } from "./effects";
import { ruleViolation } from "./errors";

/**
 * Recusa enquanto os registros do app estão sendo copiados para o componente.
 * A mensagem fala em "conexão" de propósito: o app de ponto guarda a marcação
 * no aparelho e reenvia sozinho quando a recusa parece falta de conexão.
 */
export const MAINTENANCE_MESSAGE =
  "Sem conexão com o REP-P: manutenção em andamento. A marcação fica guardada no aparelho e é enviada sozinha depois.";

export async function componentState(ctx: Pick<QueryCtx, "db">) {
  return await ctx.db
    .query("clockComponentState")
    .withIndex("by_key", (q) => q.eq("key", "default"))
    .unique();
}

export async function assertWritable(ctx: Pick<QueryCtx, "db">): Promise<void> {
  const state = await componentState(ctx);
  if (state?.status === "importing") throw ruleViolation(MAINTENANCE_MESSAGE);
}

/**
 * Mutation pública do componente: recusa durante a importação e devolve
 * `{ value, effects }` (auditoria e dias recalculados para o app).
 */
export function pontoMutation<
  Args extends PropertyValidators,
  Returns extends Validator<unknown, "required", string>,
>(definition: {
  args: Args;
  returns: Returns;
  handler: (ctx: MutationCtx, args: ObjectType<Args>) => Promise<Infer<Returns>>;
}) {
  return mutation({
    args: definition.args,
    returns: withEffectsReturn(definition.returns),
    handler: async (ctx: GeneratedMutationCtx, args: ObjectType<Args>) => {
      await assertWritable(ctx);
      const effectsCtx = withEffects(ctx);
      const value = await definition.handler(effectsCtx, args);
      return { value, effects: effectsCtx.effects };
    },
  });
}
