import type { Doc } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import { threadCases } from "./caseQueries";

/** `to` nulo: ainda em aberto. */
export type CasePeriod = { from: number; to: number | null };

/** O que separa as conversas deste atendimento das de outros pedidos do contato. */
export type CaseConversationScope = {
  origin: number;
  period: CasePeriod;
  otherOrigins: number[];
  otherPeriods: CasePeriod[];
};

const inside = ({ from, to }: CasePeriod, at: number) => at >= from && (to === null || at <= to);

/** Os trechos em que o atendimento esteve em aberto, contando as reaberturas. */
async function openPeriods(ctx: QueryCtx, row: Doc<"whatsappCases">): Promise<CasePeriod[]> {
  const periods: CasePeriod[] = [{ from: row.createdAt, to: null }];
  const events = ctx.db
    .query("whatsappCaseEvents")
    .withIndex("by_caseId", (q) => q.eq("caseId", row._id));
  for await (const event of events) {
    const last = periods[periods.length - 1]!;
    if (event.kind === "closed") last.to = event.createdAt;
    if (event.kind === "reopened") periods.push({ from: event.createdAt, to: null });
  }
  return periods;
}

export async function caseConversationScope(
  ctx: QueryCtx,
  row: Doc<"whatsappCases">
): Promise<CaseConversationScope> {
  const others = (await threadCases(ctx, row)).filter((other) => other._id !== row._id);
  const otherPeriods: CasePeriod[] = [];
  for (const other of others) otherPeriods.push(...(await openPeriods(ctx, other)));
  return {
    origin: row.chatwootConversationId,
    period: { from: row.createdAt, to: row.closedAt ?? null },
    otherOrigins: others.map((other) => other.chatwootConversationId),
    otherPeriods,
  };
}

/**
 * A conversa de origem e as que o cliente abriu até o encerramento. O intervalo
 * antes de uma reabertura conta, porque costuma ser o motivo dela, menos o que
 * pertence a outro protocolo. Vale a data de criação: a última atividade muda.
 */
export function belongsToCase(
  scope: CaseConversationScope,
  conversation: { id: number; createdAt: number | null }
): boolean {
  const { id, createdAt } = conversation;
  if (id === scope.origin) return true;
  if (createdAt === null || !inside(scope.period, createdAt)) return false;
  return (
    !scope.otherOrigins.includes(id) &&
    !scope.otherPeriods.some((period) => inside(period, createdAt))
  );
}
