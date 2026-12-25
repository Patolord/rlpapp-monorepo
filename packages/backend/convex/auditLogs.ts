import { v } from "convex/values";
import { paginationOptsValidator } from "convex/server";
import { listAuditLogsByRecord, listAuditLogsByTable } from "./lib/audit";
import { adminQuery, requirePermission, type Permission } from "./lib/rbac";
import type { Doc } from "./_generated/dataModel";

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

function assertCanAudit(user: Doc<"users">, tableName: string): void {
  const permission = RESTRICTED_TABLES[tableName];
  if (permission) requirePermission(user, permission);
}

export const auditLogValidator = v.object({
  _id: v.id("auditLogs"),
  userId: v.id("users"),
  userName: v.union(v.string(), v.null()),
  agentTokenName: v.union(v.string(), v.null()),
  action: v.string(),
  tableName: v.string(),
  recordId: v.string(),
  details: v.union(v.string(), v.null()),
  entityLabel: v.union(v.string(), v.null()),
  source: v.union(v.string(), v.null()),
  schemaVersion: v.union(v.number(), v.null()),
  changes: v.union(
    v.array(
      v.object({
        field: v.string(),
        previousValue: v.union(v.string(), v.null()),
        newValue: v.union(v.string(), v.null()),
      })
    ),
    v.null()
  ),
  snapshotBefore: v.union(v.string(), v.null()),
  snapshotAfter: v.union(v.string(), v.null()),
  createdAt: v.number(),
});

export const listByRecord = adminQuery({
  args: {
    tableName: v.string(),
    recordId: v.string(),
    paginationOpts: paginationOptsValidator,
  },
  returns: v.object({
    page: v.array(auditLogValidator),
    isDone: v.boolean(),
    continueCursor: v.string(),
    pageStatus: v.optional(v.union(v.string(), v.null())),
  }),
  handler: async (ctx, args) => {
    assertCanAudit(ctx.user, args.tableName);
    return await listAuditLogsByRecord(ctx, args);
  },
});

export const listByTable = adminQuery({
  args: {
    tableName: v.string(),
    paginationOpts: paginationOptsValidator,
  },
  returns: v.object({
    page: v.array(auditLogValidator),
    isDone: v.boolean(),
    continueCursor: v.string(),
    pageStatus: v.optional(v.union(v.string(), v.null())),
  }),
  handler: async (ctx, args) => {
    assertCanAudit(ctx.user, args.tableName);
    return await listAuditLogsByTable(ctx, args);
  },
});
