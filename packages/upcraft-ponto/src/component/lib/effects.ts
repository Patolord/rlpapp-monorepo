import { v, type Infer, type Validator } from "convex/values";
import type { MutationCtx as GeneratedMutationCtx } from "../_generated/server";
import { timeClockPunchRole } from "../validators";

/**
 * O que uma mutation do componente pede ao app que a chamou, além do
 * resultado: as linhas de auditoria (o log de auditoria é do app) e os dias
 * de ponto que mudaram (o app encerra a localização em serviço de quem saiu,
 * e outras reações que são dele). O `Ponto` do cliente repassa isso aos
 * ganchos do app.
 */

/** Quem fez a operação: o usuário autenticado no app. */
export const actorValidator = v.object({ userId: v.string(), name: v.string() });
export type Actor = Infer<typeof actorValidator>;

export const auditEntryValidator = v.object({
  actor: v.union(actorValidator, v.null()),
  action: v.union(v.literal("create"), v.literal("update"), v.literal("delete")),
  tableName: v.string(),
  recordId: v.string(),
  entityLabel: v.optional(v.string()),
  details: v.optional(v.string()),
  snapshotBefore: v.optional(v.any()),
  snapshotAfter: v.optional(v.any()),
});
export type AuditEntry = Infer<typeof auditEntryValidator>;

/** Um dia de ponto recalculado: a situação da pessoa nele depois da mudança. */
export const dayChangeValidator = v.object({
  userId: v.string(),
  date: v.string(),
  status: v.union(
    v.literal("on_site"),
    v.literal("lunch"),
    v.literal("away"),
    v.literal("left"),
    v.literal("absent")
  ),
  lastKind: v.union(timeClockPunchRole, v.null()),
});
export type DayChange = Infer<typeof dayChangeValidator>;

export const effectsValidator = v.object({
  audit: v.array(auditEntryValidator),
  days: v.array(dayChangeValidator),
});
export type Effects = Infer<typeof effectsValidator>;

/** Contexto das mutations do componente: o do Convex e os efeitos a devolver. */
export type MutationCtx = GeneratedMutationCtx & { effects: Effects };

export function withEffects(ctx: GeneratedMutationCtx): MutationCtx {
  return Object.assign(ctx, { effects: { audit: [], days: [] } as Effects });
}

/** Retorno de uma mutation com efeitos: `{ value, effects }`. */
export function withEffectsReturn<V extends Validator<unknown, "required", string>>(value: V) {
  return v.object({ value, effects: effectsValidator });
}

export type AuditParams = Omit<AuditEntry, "actor">;

/** Pede ao app uma linha de auditoria. */
export function logAudit(ctx: MutationCtx, actor: Actor | null, params: AuditParams): void {
  ctx.effects.audit.push({ actor, ...params });
}

/** Avisa o app de um dia recalculado (a última mudança do dia vale). */
export function noteDayChange(ctx: MutationCtx, change: DayChange): void {
  const days = ctx.effects.days.filter(
    (day) => day.userId !== change.userId || day.date !== change.date
  );
  ctx.effects.days = [...days, change];
}

/** Id de uma pessoa no app que instala o componente (o usuário dele). */
export type UserId = string;
