import { v, type Infer } from "convex/values";
import { cashDayOf, isCashDay } from "@rlpapp/shared/financeiro/cashflow";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { diffFields, logAudit } from "../../lib/audit";
import { notFound, ruleViolation } from "../../lib/domainErrors";
import { cashInstallment } from "../../schema/cashflow";
import { resolveContractDirection } from "../contracts/rules";
import { latestBalance } from "./settings";

/** Quando cada OC e cada contrato de empreiteiro é pago. */

const MAX_INSTALLMENTS = 60;
export const MAX_ORDERS_PAID_AT_ONCE = 200;

export const paymentSourceArg = v.union(
  v.object({ kind: v.literal("purchase_order"), id: v.id("purchaseOrders") }),
  v.object({ kind: v.literal("contract"), id: v.id("contracts") })
);
export type PaymentSource = Infer<typeof paymentSourceArg>;
type Installment = Infer<typeof cashInstallment>;

export const paymentPlanValidator = v.object({
  /** Fornecedor ou empreiteiro. */
  title: v.string(),
  projectName: v.union(v.string(), v.null()),
  amountCents: v.number(),
  installments: v.array(cashInstallment),
  /** Versão das parcelas, devolvida ao gravar; null = ainda não há. */
  updatedAt: v.union(v.number(), v.null()),
});

export async function findPaymentPlan(
  ctx: QueryCtx,
  sourceId: PaymentSource["id"]
): Promise<Doc<"cashPaymentPlans"> | null> {
  return await ctx.db
    .query("cashPaymentPlans")
    .withIndex("by_source_id", (q) => q.eq("source.id", sourceId))
    .unique();
}

/** O que está sendo pago; recusa o que a RLP não paga. */
async function describeSource(ctx: QueryCtx, source: PaymentSource) {
  if (source.kind === "purchase_order") {
    const order = await ctx.db.get("purchaseOrders", source.id);
    if (!order) throw notFound("Ordem de compra não encontrada");
    if (order.billing === "direct") {
      throw ruleViolation("Essa OC é de faturamento direto: quem paga é o cliente");
    }
    const supplier = order.supplierId ? await ctx.db.get("suppliers", order.supplierId) : null;
    return {
      title: `OC ${order.number} · ${supplier?.name ?? order.supplierNameRaw ?? "Sem fornecedor"}`,
      projectId: order.projectId,
      amountCents: order.amountCents,
    };
  }
  const contract = await ctx.db.get("contracts", source.id);
  if (!contract) throw notFound("Contrato não encontrado");
  if (resolveContractDirection(contract) !== "contractor_hire") {
    throw ruleViolation("Só contrato de empreiteiro tem pagamento: o do cliente é recebido por medição");
  }
  const contractor = contract.contractorId
    ? await ctx.db.get("contractors", contract.contractorId)
    : null;
  return {
    title: `${contractor?.name ?? "Empreiteiro"} · ${contract.title}`,
    projectId: contract.projectId,
    amountCents: contract.valueCents,
  };
}

export async function getPaymentPlan(
  ctx: QueryCtx,
  source: PaymentSource
): Promise<Infer<typeof paymentPlanValidator>> {
  const { title, projectId, amountCents } = await describeSource(ctx, source);
  const [project, plan] = await Promise.all([
    projectId ? ctx.db.get("projects", projectId) : null,
    findPaymentPlan(ctx, source.id),
  ]);
  return {
    title,
    projectName: project?.name ?? null,
    amountCents,
    installments: plan?.installments ?? [],
    updatedAt: plan?.updatedAt ?? null,
  };
}

function readInstallments(installments: Installment[], amountCents: number): Installment[] {
  if (installments.length > MAX_INSTALLMENTS) {
    throw ruleViolation(`Máximo de ${MAX_INSTALLMENTS} parcelas`);
  }
  const today = cashDayOf(Date.now());
  let total = 0;
  for (const installment of installments) {
    if (!Number.isSafeInteger(installment.amountCents) || installment.amountCents <= 0) {
      throw ruleViolation("Toda parcela precisa de um valor maior que zero");
    }
    if (!isCashDay(installment.dueOn)) throw ruleViolation("Toda parcela precisa de vencimento");
    if (installment.paidOn !== undefined) {
      if (!isCashDay(installment.paidOn)) throw ruleViolation("A data do pagamento não é válida");
      if (installment.paidOn > today) {
        throw ruleViolation("O pagamento não pode ser de um dia que ainda não chegou");
      }
    }
    total += installment.amountCents;
  }
  if (total > amountCents) throw ruleViolation("As parcelas somam mais que o valor total");
  return [...installments].sort((a, b) => a.dueOn.localeCompare(b.dueOn));
}

async function writePlan(
  ctx: MutationCtx,
  user: Doc<"users">,
  source: PaymentSource,
  title: string,
  installments: Installment[]
): Promise<void> {
  const existing = await findPaymentPlan(ctx, source.id);
  if (!existing && installments.length === 0) return;
  const next = { source, installments, updatedAt: Date.now(), updatedByUserId: user._id };
  const changes = diffFields<Partial<Doc<"cashPaymentPlans">>>(existing ?? {}, next, [
    "installments",
  ]);
  if (changes.length === 0) return;
  let planId = existing?._id;
  if (planId) await ctx.db.replace("cashPaymentPlans", planId, next);
  else planId = await ctx.db.insert("cashPaymentPlans", next);
  await logAudit(ctx, user, {
    action: existing ? "update" : "create",
    tableName: "cashPaymentPlans",
    recordId: planId,
    details: `Pagamento de ${title}`,
    changes,
  });
}

/** Grava todas as parcelas de uma OC ou contrato; lista vazia volta ao vencimento suposto. */
export async function savePaymentPlan(
  ctx: MutationCtx,
  user: Doc<"users">,
  input: { source: PaymentSource; installments: Installment[]; expectedUpdatedAt: number | null }
): Promise<void> {
  const existing = await findPaymentPlan(ctx, input.source.id);
  // Gravar por cima apagaria um pagamento que outra pessoa acabou de marcar.
  if ((existing?.updatedAt ?? null) !== input.expectedUpdatedAt) {
    throw ruleViolation("Estas parcelas mudaram em outra tela. Feche e abra de novo para ver as atuais");
  }
  const { title, amountCents } = await describeSource(ctx, input.source);
  await writePlan(ctx, user, input.source, title, readInstallments(input.installments, amountCents));
}

/**
 * OCs antigas que já tinham sido pagas antes do último saldo informado: saem da
 * conferência sem mexer no caixa. O que já tem parcelas não é alterado.
 */
export async function markOrdersPaidBeforeBalance(
  ctx: MutationCtx,
  user: Doc<"users">,
  purchaseOrderIds: Id<"purchaseOrders">[]
): Promise<number> {
  if (purchaseOrderIds.length > MAX_ORDERS_PAID_AT_ONCE) {
    throw ruleViolation(`Máximo de ${MAX_ORDERS_PAID_AT_ONCE} ordens de compra por vez`);
  }
  const balance = await latestBalance(ctx);
  if (!balance) throw ruleViolation("Informe o saldo do caixa antes de marcar o que já foi pago");
  let marked = 0;
  for (const id of new Set(purchaseOrderIds)) {
    const source = { kind: "purchase_order" as const, id };
    const { title, amountCents } = await describeSource(ctx, source);
    const plan = await findPaymentPlan(ctx, id);
    if (plan && plan.installments.length > 0) continue;
    if (amountCents <= 0) continue;
    await writePlan(ctx, user, source, title, [
      { dueOn: balance.day, amountCents, paidOn: balance.day },
    ]);
    marked += 1;
  }
  return marked;
}
