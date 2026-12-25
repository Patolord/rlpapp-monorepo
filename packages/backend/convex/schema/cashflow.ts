import { defineTable } from "convex/server";
import { v } from "convex/values";

// Caixa: o que o app não sabia para prever o caixa. O resto da previsão
// (medições, OCs, empreiteiros, folha) é lido das tabelas de origem
// (model/cashflow/forecast.ts). Todo dia é "YYYY-MM-DD" em Brasília.

export const cashDirection = v.union(v.literal("in"), v.literal("out"));

export const cashEntryCategory = v.union(
  v.literal("maintenance"),
  v.literal("rent"),
  v.literal("tax"),
  v.literal("loan"),
  v.literal("partners"),
  v.literal("services"),
  v.literal("vehicle"),
  v.literal("other")
);

export const cashInstallment = v.object({
  dueOn: v.string(),
  amountCents: v.number(),
  // Dia em que foi paga; ausente = em aberto.
  paidOn: v.optional(v.string()),
});

export const cashflowTables = {
  // Singleton (key = "default"). Campo ausente = ainda não informado, que é
  // diferente de zero: a tela avisa que a conta está sem ele.
  cashSettings: defineTable({
    key: v.literal("default"),
    // Abaixo deste saldo, a semana está apertada.
    minimumCents: v.optional(v.number()),
    // Prazo de quem não tem vencimento: medição aprovada e OC.
    receivableDays: v.optional(v.number()),
    payableDays: v.optional(v.number()),
    // Encargos sobre os salários e imposto sobre o faturamento, em %.
    payrollChargesPercent: v.optional(v.number()),
    revenueTaxPercent: v.optional(v.number()),
    updatedAt: v.number(),
    updatedByUserId: v.id("users"),
  }).index("by_key", ["key"]),
  // Saldo de todas as contas no fim do dia `day`. O mais novo é o ponto de
  // partida da previsão; os anteriores ficam de histórico.
  cashBalances: defineTable({
    day: v.string(),
    balanceCents: v.number(),
    createdAt: v.number(),
    createdByUserId: v.id("users"),
  }).index("by_day", ["day"]),
  // Entradas e saídas que não têm registro no app: aluguel, impostos fixos,
  // empréstimo, mensalidade de contrato de manutenção.
  cashEntries: defineTable({
    direction: cashDirection,
    category: cashEntryCategory,
    description: v.string(),
    amountCents: v.number(),
    dueOn: v.string(),
    // Repete todo mês no dia de `dueOn`, até `endsOn` (ausente = sem fim).
    monthly: v.boolean(),
    endsOn: v.optional(v.string()),
    // Só nos que não repetem: o dia em que foi pago ou recebido.
    settledOn: v.optional(v.string()),
    createdAt: v.number(),
    createdByUserId: v.id("users"),
    updatedAt: v.optional(v.number()),
    updatedByUserId: v.optional(v.id("users")),
  }).index("by_monthly_and_settledOn_and_dueOn", ["monthly", "settledOn", "dueOn"]),
  // Quando uma OC ou um contrato de empreiteiro é pago, em uma ou mais
  // parcelas. Uma linha por OC ou contrato.
  cashPaymentPlans: defineTable({
    source: v.union(
      v.object({ kind: v.literal("purchase_order"), id: v.id("purchaseOrders") }),
      v.object({ kind: v.literal("contract"), id: v.id("contracts") })
    ),
    installments: v.array(cashInstallment),
    updatedAt: v.number(),
    updatedByUserId: v.id("users"),
  })
    .index("by_source_id", ["source.id"])
    .index("by_updatedAt", ["updatedAt"]),
};
