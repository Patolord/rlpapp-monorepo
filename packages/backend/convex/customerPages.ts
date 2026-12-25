import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { markLinkOpened } from "./model/serviceOrders/customerLinks";
import {
  customerEquipmentValidator,
  customerPageValidator,
  customerPlanValidator,
  customerPlanVisits,
  customerPlanVisitValidator,
  openCustomerEquipment,
  openCustomerPage,
  openCustomerPlan,
  openCustomerVisit,
} from "./model/serviceOrders/customerPage";
import { customerReportValidator } from "./model/serviceOrders/customerReport";
import { sendRequest } from "./model/serviceOrders/customerRequests";

// Página do cliente. Tudo aqui é público: quem autoriza é o token do link, que
// só alcança os dados do cliente dele (model/serviceOrders/customerPage.ts).

const token = v.string();

// `siteId` escolhe um dos locais do cliente; o link de um local só o ignora.
export const open = query({
  args: { token, siteId: v.optional(v.string()) },
  returns: v.union(customerPageValidator, v.null()),
  handler: async (ctx, args) => await openCustomerPage(ctx, args),
});

export const equipment = query({
  args: { token, siteId: v.optional(v.string()) },
  returns: v.union(customerEquipmentValidator, v.null()),
  handler: async (ctx, args) => await openCustomerEquipment(ctx, args),
});

export const visit = query({
  args: { token, orderId: v.string() },
  returns: v.union(customerReportValidator, v.null()),
  handler: async (ctx, args) => await openCustomerVisit(ctx, args),
});

export const plan = query({
  args: { token, planId: v.string() },
  returns: v.union(customerPlanValidator, v.null()),
  handler: async (ctx, args) => await openCustomerPlan(ctx, args),
});

/** Visitas concluídas do plano no período (competências "2026-12", até 12 meses). */
export const planVisits = query({
  args: { token, planId: v.string(), from: v.string(), to: v.string() },
  returns: v.array(customerPlanVisitValidator),
  handler: async (ctx, args) => await customerPlanVisits(ctx, args),
});

export const markOpened = mutation({
  args: { token },
  returns: v.null(),
  handler: async (ctx, args) => {
    await markLinkOpened(ctx, args.token);
    return null;
  },
});

export const request = mutation({
  args: {
    token,
    siteId: v.optional(v.string()),
    contactName: v.string(),
    contactPhone: v.string(),
    text: v.string(),
    equipmentKey: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    await sendRequest(ctx, args);
    return null;
  },
});
