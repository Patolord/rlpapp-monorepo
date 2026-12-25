import { requirePermission, type Permission } from "../../lib/rbac";
import type { Doc } from "../../_generated/dataModel";

/**
 * Tabelas que nem todo administrador vê: a auditoria delas guarda os mesmos
 * valores, então pede a mesma permissão da tela.
 */
const RESTRICTED_TABLES: Partial<Record<string, Permission>> = {
  cashSettings: "caixa.read",
  cashBalances: "caixa.read",
  cashEntries: "caixa.read",
  cashPaymentPlans: "caixa.read",
  projectBudgets: "resultado.read",
  projectExpenses: "resultado.read",
};

export function assertCanAudit(user: Doc<"users">, tableName: string): void {
  const permission = RESTRICTED_TABLES[tableName];
  if (permission) requirePermission(user, permission);
}
