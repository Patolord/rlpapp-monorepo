import { v, type Infer } from "convex/values";
import { countedPurchaseOrders } from "@rlpapp/shared/compras/purchaseOrders";
import type { Doc, Id } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import { notFound } from "../../lib/domainErrors";
import { isProjectArchived, resolveCustomerLabel } from "../engineering/projects";
import { calculateProjectResult, compareByVariance } from "./calc";

/** Leitura do resultado: junta contrato, OCs, empreiteiros, despesas e custo orçado de cada obra. */

/** Teto de documentos lidos por tabela e obra; acima dele o resultado sai como parcial. */
const MAX_PER_PROJECT = 2000;

const nullableNumber = v.union(v.number(), v.null());

export const resultGapValidator = v.union(
  v.literal("contract"),
  v.literal("budget"),
  v.literal("tax"),
  v.literal("stock"),
  v.literal("truncated")
);

const resultFields = {
  contractCents: v.number(),
  directBilledCents: v.number(),
  taxPercent: nullableNumber,
  taxCents: nullableNumber,
  lines: v.array(
    v.object({
      key: v.union(v.literal("material"), v.literal("labor"), v.literal("other")),
      budgetCents: nullableNumber,
      expectedOverrideCents: nullableNumber,
      committedCents: v.number(),
      expectedCents: v.number(),
    })
  ),
  committedCents: v.number(),
  budgetCents: v.number(),
  expectedCents: v.number(),
  uncommittedCents: v.number(),
  budgetedProfitCents: nullableNumber,
  expectedProfitCents: nullableNumber,
  expectedMarginPercent: nullableNumber,
  varianceCents: nullableNumber,
  gaps: v.array(resultGapValidator),
};

export const projectResultValidator = v.object({
  ...resultFields,
  /** Quantos registros formam o comprometido, para conferir com as telas de origem. */
  purchaseOrderCount: v.number(),
  contractorContractCount: v.number(),
  contractorCents: v.number(),
  ownLaborCents: v.number(),
  /** Orçamento de onde veio o custo orçado, se foi copiado de um. */
  takeoffId: v.union(v.id("takeoffs"), v.null()),
  takeoffName: v.union(v.string(), v.null()),
  budgetUpdatedAt: nullableNumber,
});

export const resultRankingRowValidator = v.object({
  projectId: v.id("projects"),
  projectName: v.string(),
  projectSlug: v.string(),
  legacyNumber: nullableNumber,
  client: v.union(v.string(), v.null()),
  contractCents: v.number(),
  committedCents: v.number(),
  uncommittedCents: v.number(),
  budgetedProfitCents: nullableNumber,
  expectedProfitCents: nullableNumber,
  expectedMarginPercent: nullableNumber,
  varianceCents: nullableNumber,
  gaps: v.array(resultGapValidator),
});

export async function findProjectBudget(
  ctx: QueryCtx,
  projectId: Id<"projects">
): Promise<Doc<"projectBudgets"> | null> {
  return await ctx.db
    .query("projectBudgets")
    .withIndex("by_project", (q) => q.eq("projectId", projectId))
    .unique();
}

function sumAmounts(rows: readonly { amountCents: number }[]): number {
  return rows.reduce((total, row) => total + row.amountCents, 0);
}

async function readProjectResult(ctx: QueryCtx, projectId: Id<"projects">) {
  const [allOrders, contracts, expenses, budget, postedDocuments] = await Promise.all([
    ctx.db
      .query("purchaseOrders")
      .withIndex("by_projectId_and_issuedAt", (q) => q.eq("projectId", projectId))
      .take(MAX_PER_PROJECT + 1),
    ctx.db
      .query("contracts")
      .withIndex("by_project", (q) => q.eq("projectId", projectId))
      .take(MAX_PER_PROJECT + 1),
    ctx.db
      .query("projectExpenses")
      .withIndex("by_projectId_and_incurredAt", (q) => q.eq("projectId", projectId))
      .take(MAX_PER_PROJECT + 1),
    findProjectBudget(ctx, projectId),
    ctx.db
      .query("inventoryDocuments")
      .withIndex("by_project_status", (q) => q.eq("projectId", projectId).eq("status", "posted"))
      .take(MAX_PER_PROJECT + 1),
  ]);
  const orders = countedPurchaseOrders(allOrders);
  // Sem direção = venda ao cliente (contratos de antes do campo).
  const sales = contracts.filter((c) => c.direction !== "contractor_hire");
  const hires = contracts.filter((c) => c.direction === "contractor_hire");
  const contractorCents = hires.reduce((total, c) => total + c.valueCents, 0);
  const ownLaborCents = sumAmounts(expenses.filter((e) => e.category === "labor"));

  const result = calculateProjectResult({
    contractCents: sales.reduce((total, c) => total + c.valueCents, 0),
    directBilledCents: sumAmounts(orders.filter((order) => order.billing === "direct")),
    taxPercent: budget?.taxPercent,
    lines: {
      material: {
        budgetCents: budget?.materialCents,
        expectedOverrideCents: budget?.expectedMaterialCents,
        committedCents: sumAmounts(orders),
      },
      labor: {
        budgetCents: budget?.laborCents,
        expectedOverrideCents: budget?.expectedLaborCents,
        committedCents: contractorCents + ownLaborCents,
      },
      other: {
        budgetCents: budget?.otherCents,
        expectedOverrideCents: budget?.expectedOtherCents,
        committedCents: sumAmounts(expenses.filter((e) => e.category !== "labor")),
      },
    },
    hasStockTransfers: postedDocuments.some((document) => document.type === "transfer"),
    truncated: [allOrders, contracts, expenses].some((rows) => rows.length > MAX_PER_PROJECT),
  });
  return { result, budget, orders, hires, contractorCents, ownLaborCents };
}

export async function getProjectResult(
  ctx: QueryCtx,
  projectId: Id<"projects">
): Promise<Infer<typeof projectResultValidator>> {
  const project = await ctx.db.get("projects", projectId);
  if (!project) throw notFound("Obra não encontrada");
  const { result, budget, orders, hires, contractorCents, ownLaborCents } =
    await readProjectResult(ctx, projectId);
  const takeoff = budget?.takeoffId ? await ctx.db.get("takeoffs", budget.takeoffId) : null;
  return {
    ...result,
    purchaseOrderCount: orders.length,
    contractorContractCount: hires.length,
    contractorCents,
    ownLaborCents,
    takeoffId: takeoff?._id ?? null,
    takeoffName: takeoff?.name ?? null,
    budgetUpdatedAt: budget?.updatedAt ?? null,
  };
}

/** Todas as obras não arquivadas, da que mais perdeu lucro para a que mais ganhou. */
export async function rankProjectResults(
  ctx: QueryCtx
): Promise<Infer<typeof resultRankingRowValidator>[]> {
  // eslint-disable-next-line @convex-dev/no-collect-in-query -- o ranking precisa de todas as obras (dezenas)
  const projects = await ctx.db.query("projects").collect();
  const customerLabels = new Map<string, string | null>();
  const rows = await Promise.all(
    projects
      .filter((project) => !isProjectArchived(project))
      .map(async (project) => {
        const { result } = await readProjectResult(ctx, project._id);
        return {
          projectId: project._id,
          projectName: project.name,
          projectSlug: project.slug ?? project._id,
          legacyNumber: project.legacyNumber ?? null,
          client: await resolveCustomerLabel(ctx, project, customerLabels),
          contractCents: result.contractCents,
          committedCents: result.committedCents,
          uncommittedCents: result.uncommittedCents,
          budgetedProfitCents: result.budgetedProfitCents,
          expectedProfitCents: result.expectedProfitCents,
          expectedMarginPercent: result.expectedMarginPercent,
          varianceCents: result.varianceCents,
          gaps: result.gaps,
        };
      })
  );
  return rows.sort(compareByVariance);
}
