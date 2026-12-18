/**
 * Cliente do componente Upcraft Time REP-P para o app que o instala.
 *
 * O app autentica, confere as permissões dele e chama o componente com quem
 * fez a operação (`actor`). As mutations do componente devolvem
 * `{ value, effects }`: `Ponto.mutate` repassa os efeitos aos ganchos do app
 * (a linha de auditoria, os dias de ponto recalculados) e devolve `value`.
 */

import type {
  FunctionArgs,
  FunctionReference,
  FunctionReturnType,
  GenericActionCtx,
  GenericDataModel,
  GenericMutationCtx,
  GenericQueryCtx,
} from "convex/server";
import type { ComponentApi } from "../component/_generated/component";
import type { Actor, AuditEntry, DayChange, Effects } from "../component/lib/effects";
import type { FilesReader } from "../signing/files";

export type { Actor, AuditEntry, DayChange, Effects, ComponentApi };
export { IMPORT_TABLES, type ImportTable } from "../component/importTables";

type RunQueryCtx = Pick<GenericQueryCtx<GenericDataModel>, "runQuery">;
type RunMutationCtx = Pick<GenericMutationCtx<GenericDataModel>, "runQuery" | "runMutation">;
type RunActionCtx = Pick<GenericActionCtx<GenericDataModel>, "runQuery" | "runMutation" | "runAction">;

/** Uma mutation do componente que devolve `{ value, effects }`. */
export type EffectfulMutation = FunctionReference<
  "mutation",
  "internal",
  Record<string, unknown>,
  { value: unknown; effects: Effects }
>;

export type PontoHooks<Ctx> = {
  /** Grava a linha de auditoria (o log é do app). */
  onAudit?: (ctx: Ctx, entry: AuditEntry) => Promise<void>;
  /** Reage a um dia de ponto recalculado (ex.: encerrar a localização em serviço). */
  onDayChange?: (ctx: Ctx, change: DayChange) => Promise<void>;
};

export class Ponto<Ctx extends RunMutationCtx = RunMutationCtx> {
  constructor(
    public readonly component: ComponentApi,
    private readonly hooks: PontoHooks<Ctx> = {}
  ) {}

  /** Chama uma mutation do componente, repassa os efeitos e devolve o resultado. */
  async mutate<F extends EffectfulMutation>(
    ctx: Ctx,
    fn: F,
    args: FunctionArgs<F>
  ): Promise<FunctionReturnType<F>["value"]> {
    const run = ctx.runMutation as (fn: F, args: FunctionArgs<F>) => Promise<FunctionReturnType<F>>;
    const { value, effects } = await run.call(ctx, fn, args);
    await this.applyEffects(ctx, effects);
    return value;
  }

  /** Repassa os efeitos de uma mutation aos ganchos do app, na ordem. */
  async applyEffects(ctx: Ctx, effects: Effects): Promise<void> {
    if (this.hooks.onAudit) {
      for (const entry of effects.audit) await this.hooks.onAudit(ctx, entry);
    }
    if (this.hooks.onDayChange) {
      for (const change of effects.days) await this.hooks.onDayChange(ctx, change);
    }
  }

  /** As leituras das saídas assinadas (`@upcraft/ponto/signing`), numa action do app. */
  filesReader(ctx: RunQueryCtx | RunActionCtx): FilesReader {
    const files = this.component.files;
    return {
      repIdentity: async () => await ctx.runQuery(files.getRepIdentity, {}),
      afdPage: async (args) => await ctx.runQuery(files.getAfdPage, args),
      aejData: async (args) => await ctx.runQuery(files.getAejData, args),
    };
  }
}

/** Quem fez a operação, para o componente. */
export function actorOf(user: { _id: string; name?: string | null; email?: string | null }): Actor {
  return { userId: user._id, name: user.name?.trim() || user.email || "Usuário" };
}
