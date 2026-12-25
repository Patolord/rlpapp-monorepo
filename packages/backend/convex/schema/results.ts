import { defineTable } from "convex/server";
import { v } from "convex/values";

// Resultado da obra: o custo orçado, as despesas lançadas à mão e o que o
// cálculo de lucro previsto (model/results) lê delas.

/** Mão de obra própria entra na linha de mão de obra; o resto, em "Outras despesas". */
export const projectExpenseCategory = v.union(
  v.literal("labor"),
  v.literal("freight"),
  v.literal("rental"),
  v.literal("travel"),
  v.literal("meals"),
  v.literal("other")
);

export const resultsTables = {
  /** Uma linha por obra. Campo ausente = ainda não informado (diferente de zero). */
  projectBudgets: defineTable({
    projectId: v.id("projects"),
    // Custo orçado, sem BDI.
    materialCents: v.optional(v.number()),
    laborCents: v.optional(v.number()),
    otherCents: v.optional(v.number()),
    // Imposto sobre o que a RLP fatura, em % (ex.: 8,5).
    taxPercent: v.optional(v.number()),
    // Custo final previsto pela engenharia, quando difere do orçado.
    expectedMaterialCents: v.optional(v.number()),
    expectedLaborCents: v.optional(v.number()),
    expectedOtherCents: v.optional(v.number()),
    // Orçamento publicado de onde o custo orçado foi copiado.
    takeoffId: v.optional(v.id("takeoffs")),
    updatedAt: v.number(),
    updatedByUserId: v.id("users"),
  }).index("by_project", ["projectId"]),
  projectExpenses: defineTable({
    projectId: v.id("projects"),
    category: projectExpenseCategory,
    description: v.string(),
    amountCents: v.number(),
    incurredAt: v.number(),
    createdAt: v.number(),
    createdByUserId: v.id("users"),
    updatedAt: v.optional(v.number()),
    updatedByUserId: v.optional(v.id("users")),
  }).index("by_projectId_and_incurredAt", ["projectId", "incurredAt"]),
};
