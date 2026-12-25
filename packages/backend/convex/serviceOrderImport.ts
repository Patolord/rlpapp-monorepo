import { v } from "convex/values";
import { ordensMutation, ordensQuery } from "./lib/rbac";
import {
  importedVisitValidator,
  importMatches,
  importMatchesValidator,
  importResultValidator,
  importVisits,
} from "./model/serviceOrders/historyImport";

// Histórico do Auvo: conferir a planilha e trazer as visitas.

/** O que a planilha encontra no app, antes de importar. Não grava nada. */
export const check = ordensQuery({
  args: {
    taskIds: v.array(v.string()),
    customerNames: v.array(v.string()),
    technicianNames: v.array(v.string()),
  },
  returns: importMatchesValidator,
  handler: async (ctx, args) => await importMatches(ctx, args),
});

export const run = ordensMutation({
  args: { visits: v.array(importedVisitValidator) },
  returns: importResultValidator,
  handler: async (ctx, { visits }) => await importVisits(ctx, ctx.user, visits),
});
