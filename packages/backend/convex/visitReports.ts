import { v } from "convex/values";
import { query } from "./_generated/server";
import { ordensMutation, ordensQuery } from "./lib/rbac";
import {
  createReportLink,
  customerReportValidator,
  markReportSent,
  openCustomerReport,
  reportDelivery,
  reportDeliveryValidator,
  revokeReportLink,
} from "./model/serviceOrders/customerReport";
import { reportChannel } from "./schema/serviceOrders";

// Relatório da visita para o cliente. O sistema não manda nada sozinho: a
// pessoa revisa, envia e marca como enviado.

/** Pública: o cliente abre pelo link, sem entrar no app. */
export const open = query({
  args: { token: v.string() },
  returns: v.union(customerReportValidator, v.null()),
  handler: async (ctx, args) => await openCustomerReport(ctx, args.token),
});

/** Para quem dá para mandar e se já foi mandado. */
export const delivery = ordensQuery({
  args: { orderId: v.id("serviceOrders") },
  returns: reportDeliveryValidator,
  handler: async (ctx, args) => await reportDelivery(ctx, args.orderId),
});

export const createLink = ordensMutation({
  args: { orderId: v.id("serviceOrders") },
  returns: v.string(),
  handler: async (ctx, args) => await createReportLink(ctx, ctx.user, args.orderId),
});

export const revokeLink = ordensMutation({
  args: { orderId: v.id("serviceOrders") },
  returns: v.null(),
  handler: async (ctx, args) => {
    await revokeReportLink(ctx, ctx.user, args.orderId);
    return null;
  },
});

export const markSent = ordensMutation({
  args: { orderId: v.id("serviceOrders"), channel: reportChannel, to: v.optional(v.string()) },
  returns: v.null(),
  handler: async (ctx, args) => {
    await markReportSent(ctx, ctx.user, args);
    return null;
  },
});
