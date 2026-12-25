import { v, type Infer } from "convex/values";
import { countedPurchaseOrders } from "@rlpapp/shared/compras/purchaseOrders";
import { type Discipline, disciplineOf } from "@rlpapp/shared/compras/disciplines";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { logAudit } from "../../lib/audit";
import { findProjectBudget } from "./projectResult";

/** Custo orçado por disciplina, como foi vendido, e o que já se comprou de cada uma. */

const MAX_ROWS = 500;
const MAX_ORDERS = 2000;

export type ApprovedSheet = {
  sheet: string;
  saleCents: number;
  materialCents: number;
  laborCents: number;
  otherCents: number;
};

/**
 * Leva o custo das abas aprovadas para a obra. O total da obra só é preenchido
 * onde ninguém informou nada; num aditivo, soma ao que já existe.
 */
export async function addApprovedBudget(
  ctx: MutationCtx,
  user: Doc<"users">,
  input: {
    project: Doc<"projects">;
    takeoffId: Id<"takeoffs">;
    sheets: readonly ApprovedSheet[];
    isAddendum: boolean;
  }
): Promise<void> {
  const { project, takeoffId, sheets } = input;
  for (const sheet of sheets) {
    await ctx.db.insert("projectDisciplineBudgets", {
      projectId: project._id,
      takeoffId,
      discipline: disciplineOf(sheet.sheet) ?? undefined,
      ...sheet,
    });
  }

  const existing = await findProjectBudget(ctx, project._id);
  const total = (field: "materialCents" | "laborCents" | "otherCents") => {
    const approved = sheets.reduce((sum, sheet) => sum + sheet[field], 0);
    const current = existing?.[field];
    if (current === undefined) return approved;
    return input.isAddendum ? current + approved : current;
  };
  const totals = {
    materialCents: total("materialCents"),
    laborCents: total("laborCents"),
    otherCents: total("otherCents"),
  };
  const stamp = { updatedAt: Date.now(), updatedByUserId: user._id };
  let budgetId = existing?._id;
  if (existing) await ctx.db.patch("projectBudgets", existing._id, { ...totals, ...stamp });
  else {
    budgetId = await ctx.db.insert("projectBudgets", {
      projectId: project._id,
      takeoffId,
      ...totals,
      ...stamp,
    });
  }
  await logAudit(ctx, user, {
    action: existing ? "update" : "create",
    tableName: "projectBudgets",
    recordId: budgetId!,
    details: `Custo orçado da obra "${project.name}" trazido do orçamento aprovado`,
  });
}

export const disciplineResultValidator = v.object({
  /** null: a aba ou a OC não é de nenhuma disciplina da lista. */
  discipline: v.union(v.string(), v.null()),
  /** Abas aprovadas que formam a linha. */
  sheets: v.array(v.string()),
  saleCents: v.number(),
  materialCents: v.number(),
  laborCents: v.number(),
  otherCents: v.number(),
  /** Ordens de compra que contam. */
  orderedCents: v.number(),
});
type DisciplineResult = Infer<typeof disciplineResultValidator>;

/** Vazio quando a obra não nasceu de um orçamento aprovado no app. */
export async function listDisciplineResults(
  ctx: QueryCtx,
  projectId: Id<"projects">
): Promise<DisciplineResult[]> {
  const budgets = await ctx.db
    .query("projectDisciplineBudgets")
    .withIndex("by_projectId", (q) => q.eq("projectId", projectId))
    .take(MAX_ROWS);
  if (budgets.length === 0) return [];
  const orders = await ctx.db
    .query("purchaseOrders")
    .withIndex("by_projectId_and_issuedAt", (q) => q.eq("projectId", projectId))
    .take(MAX_ORDERS);

  const rows = new Map<Discipline | null, DisciplineResult>();
  const rowOf = (discipline: Discipline | null) => {
    let row = rows.get(discipline);
    if (!row) {
      row = {
        discipline,
        sheets: [],
        saleCents: 0,
        materialCents: 0,
        laborCents: 0,
        otherCents: 0,
        orderedCents: 0,
      };
      rows.set(discipline, row);
    }
    return row;
  };
  for (const budget of budgets) {
    const row = rowOf(disciplineOf(budget.discipline));
    if (!row.sheets.includes(budget.sheet)) row.sheets.push(budget.sheet);
    row.saleCents += budget.saleCents;
    row.materialCents += budget.materialCents;
    row.laborCents += budget.laborCents;
    row.otherCents += budget.otherCents;
  }
  for (const order of countedPurchaseOrders(orders)) {
    rowOf(disciplineOf(order.discipline)).orderedCents += order.amountCents;
  }
  // As sem disciplina por último: são as que alguém precisa classificar.
  return [...rows.values()].sort(
    (a, b) => Number(a.discipline === null) - Number(b.discipline === null)
  );
}
