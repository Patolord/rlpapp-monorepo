import type { Doc, Id } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import { loadDisciplineStages } from "../fieldServices/stages";
import { hasLaterApproval } from "../results/disciplineBudget";

type Approval = NonNullable<Doc<"clientProposals">["approval"]>;

const MAX_ORDERS = 2000;

/** Por que a aprovação não pode mais ser desfeita; null quando ainda pode. */
export async function findUndoBlocker(
  ctx: QueryCtx,
  takeoffId: Id<"takeoffs">,
  approval: Approval
): Promise<string | null> {
  const { projectId, contractId, approvedAt, undo } = approval;
  const orders = await ctx.db
    .query("purchaseOrders")
    .withIndex("by_projectId_and_issuedAt", (q) => q.eq("projectId", projectId))
    .order("desc")
    .take(MAX_ORDERS);
  const order = orders.find((row) => row.createdAt >= approvedAt && row.status !== "cancelled");
  if (order) return `A OC ${order.number} já foi lançada na obra`;

  const request = await ctx.db
    .query("inventoryRequests")
    .withIndex("by_project", (q) => q.eq("projectId", projectId).gte("createdAt", approvedAt))
    .first();
  if (request) return "A obra já tem pedido de material";

  if (contractId) {
    const measurement = await ctx.db
      .query("medicoes")
      .withIndex("by_contract", (q) => q.eq("contractId", contractId))
      .first();
    if (measurement) return "O contrato já tem medição";
    const addendum = await ctx.db
      .query("contracts")
      .withIndex("by_parent", (q) => q.eq("parentContractId", contractId))
      .first();
    if (addendum) return "O contrato já tem aditivo";
  }
  if (await hasLaterApproval(ctx, projectId, takeoffId)) {
    return "Outro orçamento foi aprovado depois nesta obra: desfaça aquele primeiro";
  }
  for (const disciplineId of undo.disciplineIds) {
    if ((await loadDisciplineStages(ctx, disciplineId)).length > 0) {
      return "A equipe de campo já registrou serviço na obra";
    }
  }
  return undo.createdProject ? await findNewProjectWork(ctx, projectId, contractId) : null;
}

/** Na obra que nasceu da aprovação, qualquer outro lançamento de dinheiro também impede. */
async function findNewProjectWork(
  ctx: QueryCtx,
  projectId: Id<"projects">,
  contractId: Id<"contracts"> | undefined
): Promise<string | null> {
  const contracts = await ctx.db
    .query("contracts")
    .withIndex("by_project", (q) => q.eq("projectId", projectId))
    .take(2);
  if (contracts.some((contract) => contract._id !== contractId)) {
    return "A obra já tem outro contrato";
  }
  const expense = await ctx.db
    .query("projectExpenses")
    .withIndex("by_projectId_and_incurredAt", (q) => q.eq("projectId", projectId))
    .first();
  return expense ? "A obra já tem despesa lançada" : null;
}
