import { v, type Infer, type ObjectType } from "convex/values";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { diffFields, logAudit } from "../../lib/audit";
import { notFound, ruleViolation } from "../../lib/domainErrors";
import { projectExpenseCategory } from "../../schema/results";
import { isValidTimestamp } from "../kernel/timestamp";

/** Despesas da obra que não têm OC nem contrato: mão de obra própria, frete, viagem, refeição. */

const MAX_LISTED = 500;

export const projectExpenseValidator = v.object({
  _id: v.id("projectExpenses"),
  category: projectExpenseCategory,
  description: v.string(),
  amountCents: v.number(),
  incurredAt: v.number(),
  createdByName: v.union(v.string(), v.null()),
});

export const projectExpenseFields = {
  category: projectExpenseCategory,
  description: v.string(),
  amountCents: v.number(),
  incurredAt: v.number(),
};
type ExpenseInput = ObjectType<typeof projectExpenseFields>;

export async function listProjectExpenses(
  ctx: QueryCtx,
  projectId: Id<"projects">
): Promise<Infer<typeof projectExpenseValidator>[]> {
  const expenses = await ctx.db
    .query("projectExpenses")
    .withIndex("by_projectId_and_incurredAt", (q) => q.eq("projectId", projectId))
    .order("desc")
    .take(MAX_LISTED);
  return await Promise.all(
    expenses.map(async (expense) => ({
      _id: expense._id,
      category: expense.category,
      description: expense.description,
      amountCents: expense.amountCents,
      incurredAt: expense.incurredAt,
      createdByName: (await ctx.db.get("users", expense.createdByUserId))?.name ?? null,
    }))
  );
}

function readExpense(input: ExpenseInput): ExpenseInput {
  const description = input.description.trim();
  if (!description) throw ruleViolation("Descreva a despesa");
  if (!Number.isSafeInteger(input.amountCents) || input.amountCents <= 0) {
    throw ruleViolation("O valor da despesa precisa ser maior que zero");
  }
  if (!isValidTimestamp(input.incurredAt)) throw ruleViolation("Informe a data da despesa");
  return {
    category: input.category,
    description,
    amountCents: input.amountCents,
    incurredAt: input.incurredAt,
  };
}

export async function addProjectExpense(
  ctx: MutationCtx,
  user: Doc<"users">,
  input: ExpenseInput & { projectId: Id<"projects"> }
): Promise<Id<"projectExpenses">> {
  const project = await ctx.db.get("projects", input.projectId);
  if (!project) throw notFound("Obra não encontrada");
  const expense = readExpense(input);
  const expenseId = await ctx.db.insert("projectExpenses", {
    projectId: input.projectId,
    ...expense,
    createdAt: Date.now(),
    createdByUserId: user._id,
  });
  await logAudit(ctx, user, {
    action: "create",
    tableName: "projectExpenses",
    recordId: expenseId,
    details: `Despesa "${expense.description}" na obra "${project.name}"`,
  });
  return expenseId;
}

export async function updateProjectExpense(
  ctx: MutationCtx,
  user: Doc<"users">,
  input: ExpenseInput & { expenseId: Id<"projectExpenses"> }
): Promise<void> {
  const existing = await ctx.db.get("projectExpenses", input.expenseId);
  if (!existing) throw notFound("Despesa não encontrada");
  const expense = readExpense(input);
  const changes = diffFields(existing, { ...existing, ...expense }, [
    "category",
    "description",
    "amountCents",
    "incurredAt",
  ]);
  if (changes.length === 0) return;
  await ctx.db.patch("projectExpenses", input.expenseId, {
    ...expense,
    updatedAt: Date.now(),
    updatedByUserId: user._id,
  });
  await logAudit(ctx, user, {
    action: "update",
    tableName: "projectExpenses",
    recordId: input.expenseId,
    details: `Despesa "${expense.description}"`,
    changes,
  });
}

export async function removeProjectExpense(
  ctx: MutationCtx,
  user: Doc<"users">,
  expenseId: Id<"projectExpenses">
): Promise<void> {
  const existing = await ctx.db.get("projectExpenses", expenseId);
  if (!existing) throw notFound("Despesa não encontrada");
  await ctx.db.delete("projectExpenses", expenseId);
  await logAudit(ctx, user, {
    action: "delete",
    tableName: "projectExpenses",
    recordId: expenseId,
    details: `Despesa "${existing.description}"`,
    snapshotBefore: existing,
  });
}
