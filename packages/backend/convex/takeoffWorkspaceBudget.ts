"use node";

import { applySubmission, SubmissionError } from "@rlpapp/takeoff-core/agentSubmission";
import { budgetReport, budgetTabs, lineTotals } from "@rlpapp/takeoff-core/budgetReport";
import { buildBudgetWorkbook } from "@rlpapp/takeoff-core/xlsxBudgetWriter";
import {
  buildSheetExport,
  defaultXlsxOptions,
  xlsxFileName,
} from "@rlpapp/takeoff-core/xlsxExport";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { internalAction } from "./_generated/server";
import { notFound, ruleViolation } from "./lib/domainErrors";
import {
  type BudgetResult,
  budgetResultValidator,
  type ExportXlsxResult,
  exportXlsxArgs,
  exportXlsxResultValidator,
  followMergedMaterials,
  getBudgetArgs,
  loadWorkspaceProject,
  serializeWorkspaceProject,
  type SubmitQuantitiesResult,
  submitQuantitiesArgs,
  submitQuantitiesResultValidator,
  TAKEOFF_XLSX_TTL_MS,
  toBudgetResult,
  toSubmitResult,
  wantedTabs,
  type WorkspaceMaterial,
} from "./model/procurement/takeoffWorkspaceAgent";

/**
 * As contas do levantamento para um agente de fora, em Node (o Excel é escrito
 * com ExcelJS). Chamado só por `takeoffWorkspaces`, que confere a permissão.
 */

export const submitQuantities = internalAction({
  args: submitQuantitiesArgs,
  returns: submitQuantitiesResultValidator,
  handler: async (ctx, { workspaceId, ...submission }): Promise<SubmitQuantitiesResult> => {
    const { workspace, project } = await loadWorkspaceProject(ctx, workspaceId);

    const catalog: WorkspaceMaterial[] = submission.lines?.length
      ? await ctx.runQuery(internal.takeoffWorkspaces.catalogForAgent, {})
      : [];
    const now = Date.now();
    let applied;
    try {
      applied = applySubmission(project, followMergedMaterials(submission, catalog), catalog, now);
    } catch (error) {
      if (error instanceof SubmissionError) throw ruleViolation(error.message);
      throw error;
    }

    const projectStorageId: Id<"_storage"> = await ctx.storage.store(
      new Blob([serializeWorkspaceProject(applied.project)], { type: "application/json" })
    );
    let revision: number;
    try {
      revision = await ctx.runMutation(internal.takeoffWorkspaces.commitSubmission, {
        workspaceId,
        projectStorageId,
        expectedRevision: workspace.revision,
        previousProjectStorageId: workspace.projectStorageId,
        itemCount: applied.project.items.length,
      });
    } catch (error) {
      await ctx.storage.delete(projectStorageId).catch(() => undefined);
      throw error;
    }
    const report = budgetReport(applied.project, now);
    return toSubmitResult(revision, applied.project, applied.lines, report, (itemId) =>
      lineTotals(report.tabs, itemId)
    );
  },
});

export const getBudget = internalAction({
  args: getBudgetArgs,
  returns: budgetResultValidator,
  handler: async (ctx, args): Promise<BudgetResult> => {
    const { workspace, project } = await loadWorkspaceProject(ctx, args.workspaceId);
    const report = budgetReport(project, Date.now(), {
      ...defaultXlsxOptions(project),
      systems: wantedTabs(budgetTabs(project), args.disciplines),
      sectionsBy: args.sectionsBy ?? project.sectionsBy,
    });
    return toBudgetResult(workspace.revision, project, report, args.totalsOnly ?? false);
  },
});

export const exportXlsx = internalAction({
  args: exportXlsxArgs,
  returns: exportXlsxResultValidator,
  handler: async (ctx, args): Promise<ExportXlsxResult> => {
    const { workspace, project } = await loadWorkspaceProject(ctx, args.workspaceId);
    if (project.items.length === 0) throw ruleViolation("O levantamento ainda não tem linhas para exportar.");

    const options = {
      ...defaultXlsxOptions(project),
      systems: wantedTabs(budgetTabs(project), args.disciplines),
      sectionsBy: args.sectionsBy ?? project.sectionsBy,
      prices: args.prices ?? true,
      resumoLinked: true,
    };
    const sheet = buildSheetExport(project, options);
    const bytes = await buildBudgetWorkbook(sheet);
    const storageId = await ctx.storage.store(
      new Blob([new Uint8Array(bytes)], {
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      })
    );
    await ctx.scheduler.runAfter(TAKEOFF_XLSX_TTL_MS, internal.takeoffWorkspaces.deleteExportedXlsx, { storageId });
    const url = await ctx.storage.getUrl(storageId);
    if (!url) throw notFound("O Excel gerado não foi encontrado. Tente de novo.");
    const report = budgetReport(project, Date.now(), options);
    return {
      fileName: xlsxFileName(project, sheet),
      url,
      sizeBytes: bytes.byteLength,
      expiresAt: Date.now() + TAKEOFF_XLSX_TTL_MS,
      revision: workspace.revision,
      totalGeral: report.totalGeral,
      proposal: report.proposal,
      openDecisions: report.openDecisions,
    };
  },
});
