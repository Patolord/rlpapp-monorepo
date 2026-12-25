import { v, type Infer, type ObjectType } from "convex/values";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { diffFields, logAudit } from "../../lib/audit";
import { notFound, ruleViolation } from "../../lib/domainErrors";
import { findProjectBudget } from "./projectResult";

/** Custo orçado, imposto e custo previsto da obra, digitados ou copiados de um orçamento publicado. */

export const publishedBudgetValidator = v.object({
  takeoffId: v.id("takeoffs"),
  name: v.string(),
  publishedAt: v.union(v.number(), v.null()),
  materialCents: v.number(),
  laborCents: v.number(),
  /** As três linhas de extras de cada aba somadas. */
  otherCents: v.number(),
  /** Preço de venda (com BDI), para reconhecer o orçamento certo. */
  proposalCents: v.number(),
});

/** Orçamentos do App Takeoff publicados nesta obra, do mais novo para o mais antigo. */
export async function listPublishedBudgets(
  ctx: QueryCtx,
  projectId: Id<"projects">
): Promise<Infer<typeof publishedBudgetValidator>[]> {
  const takeoffs = await ctx.db
    .query("takeoffs")
    .withIndex("by_project", (q) => q.eq("projectId", projectId))
    .order("desc")
    .take(50);
  return takeoffs
    .flatMap((takeoff) => {
      if (!takeoff.budget || takeoff.status === "archived") return [];
      const totals = { materialCents: 0, laborCents: 0, otherCents: 0, proposalCents: 0 };
      for (const sheet of takeoff.budget.sheets) {
        totals.materialCents += sheet.materialCents;
        totals.laborCents += sheet.laborCents;
        totals.otherCents += 3 * sheet.extrasEachCents;
        totals.proposalCents += sheet.proposalCents;
      }
      return [
        {
          takeoffId: takeoff._id,
          name: takeoff.name,
          publishedAt: takeoff.publishedAt ?? null,
          ...totals,
        },
      ];
    })
    .sort((a, b) => (b.publishedAt ?? 0) - (a.publishedAt ?? 0));
}

const nullableNumber = v.union(v.number(), v.null());

/** null apaga o campo ("ainda não informado"), que é diferente de zero. */
export const projectBudgetArgs = {
  projectId: v.id("projects"),
  materialCents: nullableNumber,
  laborCents: nullableNumber,
  otherCents: nullableNumber,
  taxPercent: nullableNumber,
  expectedMaterialCents: nullableNumber,
  expectedLaborCents: nullableNumber,
  expectedOtherCents: nullableNumber,
  takeoffId: v.union(v.id("takeoffs"), v.null()),
};

const AMOUNT_FIELDS = [
  "materialCents",
  "laborCents",
  "otherCents",
  "expectedMaterialCents",
  "expectedLaborCents",
  "expectedOtherCents",
] as const;

function optionalAmount(value: number | null): number | undefined {
  if (value === null) return undefined;
  if (!Number.isSafeInteger(value) || value < 0) {
    throw ruleViolation("O custo da obra precisa ser um valor em centavos, zero ou maior");
  }
  return value;
}

export async function saveProjectBudget(
  ctx: MutationCtx,
  user: Doc<"users">,
  input: ObjectType<typeof projectBudgetArgs>
): Promise<void> {
  const project = await ctx.db.get("projects", input.projectId);
  if (!project) throw notFound("Obra não encontrada");
  if (input.taxPercent !== null && !(input.taxPercent >= 0 && input.taxPercent < 100)) {
    throw ruleViolation("O imposto precisa ficar entre 0% e 100%");
  }
  if (input.takeoffId !== null) {
    const takeoff = await ctx.db.get("takeoffs", input.takeoffId);
    if (!takeoff || takeoff.projectId !== input.projectId) {
      throw ruleViolation("Esse orçamento não é desta obra");
    }
  }

  const next = {
    projectId: input.projectId,
    materialCents: optionalAmount(input.materialCents),
    laborCents: optionalAmount(input.laborCents),
    otherCents: optionalAmount(input.otherCents),
    taxPercent: input.taxPercent ?? undefined,
    expectedMaterialCents: optionalAmount(input.expectedMaterialCents),
    expectedLaborCents: optionalAmount(input.expectedLaborCents),
    expectedOtherCents: optionalAmount(input.expectedOtherCents),
    takeoffId: input.takeoffId ?? undefined,
    updatedAt: Date.now(),
    updatedByUserId: user._id,
  };
  const existing = await findProjectBudget(ctx, input.projectId);
  const changes = diffFields<Partial<Doc<"projectBudgets">>>(existing ?? {}, next, [...AMOUNT_FIELDS, "taxPercent", "takeoffId"]);
  if (existing && changes.length === 0) return;
  let budgetId = existing?._id;
  if (budgetId) await ctx.db.replace("projectBudgets", budgetId, next);
  else budgetId = await ctx.db.insert("projectBudgets", next);

  await logAudit(ctx, user, {
    action: existing ? "update" : "create",
    tableName: "projectBudgets",
    recordId: budgetId,
    details: `Custo orçado da obra "${project.name}"`,
    changes,
  });
}
