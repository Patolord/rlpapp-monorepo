import { v } from "convex/values";
import { resultadoMutation, resultadoQuery } from "./lib/rbac";
import {
  listPublishedBudgets,
  projectBudgetArgs,
  publishedBudgetValidator,
  saveProjectBudget,
} from "./model/results/budget";
import { disciplineResultValidator, listDisciplineResults } from "./model/results/disciplineBudget";
import {
  addProjectExpense,
  listProjectExpenses,
  projectExpenseFields,
  projectExpenseValidator,
  removeProjectExpense,
  updateProjectExpense,
} from "./model/results/expenses";
import {
  getProjectResult,
  projectResultValidator,
  rankProjectResults,
  resultRankingRowValidator,
} from "./model/results/projectResult";

// Resultado das obras: lucro previsto, custo orçado e despesas. Só a diretoria
// por padrão (`resultado.read` / `resultado.write`).

/** Contrato, comprometido, custo previsto e lucro previsto de uma obra. */
export const getProject = resultadoQuery({
  args: { projectId: v.id("projects") },
  returns: projectResultValidator,
  handler: (ctx, { projectId }) => getProjectResult(ctx, projectId),
});

/** Orçado e comprado por disciplina, nas obras que vieram de uma proposta aprovada. */
export const byDiscipline = resultadoQuery({
  args: { projectId: v.id("projects") },
  returns: v.array(disciplineResultValidator),
  handler: (ctx, { projectId }) => listDisciplineResults(ctx, projectId),
});

/** Todas as obras não arquivadas, da que mais perdeu lucro para a que mais ganhou. */
export const ranking = resultadoQuery({
  args: {},
  returns: v.array(resultRankingRowValidator),
  handler: (ctx) => rankProjectResults(ctx),
});

/** Orçamentos publicados da obra, com o custo por linha, para copiar no custo orçado. */
export const publishedBudgets = resultadoQuery({
  args: { projectId: v.id("projects") },
  returns: v.array(publishedBudgetValidator),
  handler: (ctx, { projectId }) => listPublishedBudgets(ctx, projectId),
});

/** Grava o custo orçado, o imposto e o custo previsto da obra (null apaga o campo). */
export const saveBudget = resultadoMutation({
  args: projectBudgetArgs,
  returns: v.null(),
  handler: async (ctx, args) => {
    await saveProjectBudget(ctx, ctx.user, args);
    return null;
  },
});

export const listExpenses = resultadoQuery({
  args: { projectId: v.id("projects") },
  returns: v.array(projectExpenseValidator),
  handler: (ctx, { projectId }) => listProjectExpenses(ctx, projectId),
});

export const addExpense = resultadoMutation({
  args: { projectId: v.id("projects"), ...projectExpenseFields },
  returns: v.id("projectExpenses"),
  handler: (ctx, args) => addProjectExpense(ctx, ctx.user, args),
});

export const updateExpense = resultadoMutation({
  args: { expenseId: v.id("projectExpenses"), ...projectExpenseFields },
  returns: v.null(),
  handler: async (ctx, args) => {
    await updateProjectExpense(ctx, ctx.user, args);
    return null;
  },
});

export const removeExpense = resultadoMutation({
  args: { expenseId: v.id("projectExpenses") },
  returns: v.null(),
  handler: async (ctx, { expenseId }) => {
    await removeProjectExpense(ctx, ctx.user, expenseId);
    return null;
  },
});
