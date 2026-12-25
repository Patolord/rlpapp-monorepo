import { defineTable } from "convex/server";
import { v } from "convex/values";

// Comercial: a proposta feita ao cliente a partir de um orçamento publicado e o
// que ele aprovou dela.

/** Condições que saem impressas na proposta; campo vazio não é impresso. */
export const proposalTerms = v.object({
  paymentTerms: v.optional(v.string()),
  executionTime: v.optional(v.string()),
  validity: v.optional(v.string()),
  included: v.optional(v.string()),
  excluded: v.optional(v.string()),
  notes: v.optional(v.string()),
});

export const proposalApproval = v.object({
  approvedAt: v.number(),
  approvedByUserId: v.id("users"),
  projectId: v.id("projects"),
  // Ausente quando o contrato da obra já existia.
  contractId: v.optional(v.id("contracts")),
  // As abas que o cliente aprovou e o valor fechado de cada uma.
  sheets: v.array(v.object({ name: v.string(), saleCents: v.number() })),
});

export const salesTables = {
  /** Uma por orçamento publicado; nasce ao salvar as condições ou ao aprovar. */
  clientProposals: defineTable({
    takeoffId: v.id("takeoffs"),
    terms: proposalTerms,
    approval: v.optional(proposalApproval),
    updatedAt: v.number(),
    updatedByUserId: v.id("users"),
  })
    .index("by_takeoffId", ["takeoffId"])
    .index("by_updatedAt", ["updatedAt"]),
};
