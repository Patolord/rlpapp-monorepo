import type { api } from "@rlpapp/backend/convex/_generated/api";
import type { FunctionReturnType } from "convex/server";

export type ProjectResult = FunctionReturnType<typeof api.projectResults.getProject>;
export type ProjectExpense = FunctionReturnType<typeof api.projectResults.listExpenses>[number];
export type ResultGap = ProjectResult["gaps"][number];
export type CostLineKey = ProjectResult["lines"][number]["key"];

export const COST_LINE_LABELS: Record<CostLineKey, string> = {
  material: "Material",
  labor: "Mão de obra",
  other: "Outras despesas",
};

export const EXPENSE_CATEGORY_LABELS: Record<ProjectExpense["category"], string> = {
  labor: "Mão de obra própria",
  freight: "Frete",
  rental: "Aluguel de equipamento",
  travel: "Viagem e deslocamento",
  meals: "Alimentação",
  other: "Outras",
};

/** O que falta, curto, para a coluna do ranking. */
export const GAP_SHORT_LABELS: Record<ResultGap, string> = {
  contract: "contrato",
  budget: "custo orçado",
  tax: "imposto",
  stock: "custo do estoque enviado",
  truncated: "parte dos lançamentos",
};

/** O que falta e o que fazer, para a página da obra. */
export const GAP_DESCRIPTIONS: Record<ResultGap, string> = {
  contract: "Cadastre o contrato de venda ao cliente desta obra.",
  budget: "Informe o custo orçado de material e de mão de obra.",
  tax: "Informe o imposto sobre o faturamento (0 se não houver).",
  stock:
    "Material do estoque central foi enviado a esta obra, e o custo dele ainda não entra nesta conta.",
  truncated: "A obra tem lançamentos demais para somar de uma vez: os totais são parciais.",
};
