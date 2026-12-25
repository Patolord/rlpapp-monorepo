import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { logAudit } from "../../lib/audit";
import { ruleViolation } from "../../lib/domainErrors";
import { requirePermission } from "../../lib/rbac";
import { deleteContractById } from "../contracts/mutations";
import { archiveProject, releaseLegacyNumber } from "../engineering/projectMutations";
import { archiveDiscipline } from "../fieldServices/disciplines";
import { activeUsersWithRole, notify } from "../notifications/notify";
import { unmarkTakeoffApproved } from "../procurement/approvedTakeoff";
import { revertApprovedBudget } from "../results/disciplineBudget";
import { findProposal, requireBudgetTakeoff } from "./proposals";
import { findUndoBlocker } from "./undoBlocker";

/** Desfaz uma aprovação feita por engano, enquanto nada aconteceu por causa dela. */

/**
 * Volta a proposta para "aguardando cliente": exclui o contrato, devolve o custo
 * orçado e o orçamento ao que eram e arquiva a obra que a aprovação criou,
 * liberando o número dela.
 */
export async function undoApproval(
  ctx: MutationCtx,
  user: Doc<"users">,
  takeoffId: Id<"takeoffs">
): Promise<void> {
  requirePermission(user, "obras.gestao");
  const takeoff = await requireBudgetTakeoff(ctx, takeoffId);
  const proposal = await findProposal(ctx, takeoffId);
  const approval = proposal?.approval;
  if (!proposal || !approval) throw ruleViolation("Esta proposta não está aprovada");
  const blocker = await findUndoBlocker(ctx, takeoffId, approval);
  if (blocker) throw ruleViolation(`Não dá mais para desfazer a aprovação. ${blocker}`);

  const { projectId, contractId, undo } = approval;
  const project = await ctx.db.get("projects", projectId);
  // O contrato pode já ter sido excluído à mão.
  if (contractId && (await ctx.db.get("contracts", contractId))) {
    await deleteContractById(ctx, user, contractId);
  }
  await revertApprovedBudget(ctx, user, {
    projectId,
    takeoffId,
    before: undo.budgetBefore,
    after: undo.budgetAfter,
  });
  for (const disciplineId of undo.disciplineIds) await archiveDiscipline(ctx, user, disciplineId);
  await unmarkTakeoffApproved(ctx, takeoff, {
    projectId: undo.takeoffProjectId,
    status: undo.takeoffStatus,
  });
  if (undo.createdProject) {
    await archiveProject(ctx, user, projectId, { details: "Aprovação da proposta desfeita" });
    await releaseLegacyNumber(ctx, projectId);
  }
  await ctx.db.patch("clientProposals", proposal._id, {
    approval: undefined,
    updatedAt: Date.now(),
    updatedByUserId: user._id,
  });
  await logAudit(ctx, user, {
    action: "update",
    tableName: "clientProposals",
    recordId: proposal._id,
    entityLabel: takeoff.name,
    details: `Aprovação desfeita: obra "${project?.name ?? ""}"`,
    snapshotBefore: proposal,
  });
  await notify(
    ctx,
    await activeUsersWithRole(ctx, "compras"),
    {
      kind: "N12",
      category: "compras_estoque",
      title: `Aprovação desfeita · ${project?.name ?? takeoff.name}`,
      body: "Não compre pela lista desta proposta: o cliente ainda não aprovou.",
      target: "takeoff",
      params: { takeoffId },
    },
    { actorId: user._id }
  );
}
