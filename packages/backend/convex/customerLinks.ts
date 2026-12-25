import { v } from "convex/values";
import { ordensMutation, ordensQuery } from "./lib/rbac";
import {
  createLink,
  customerLinkValidator,
  extendLink,
  linkMonths,
  listLinks,
  revokeLink,
} from "./model/serviceOrders/customerLinks";
import {
  closeRequest,
  listRequests,
  requestRowValidator,
  scheduleRequest,
} from "./model/serviceOrders/customerRequests";
import { customerRecipients, recipientsValidator } from "./model/serviceOrders/recipients";
import { serviceOrderType } from "./schema/serviceOrders";

// Páginas dos clientes pelo lado do escritório: os links e os pedidos que
// chegam por eles.

export const list = ordensQuery({
  args: {},
  returns: v.array(customerLinkValidator),
  handler: async (ctx) => await listLinks(ctx, ctx.user),
});

export const recipients = ordensQuery({
  args: { customerId: v.id("customers") },
  returns: recipientsValidator,
  handler: async (ctx, args) => await customerRecipients(ctx, args.customerId),
});

export const create = ordensMutation({
  args: {
    customerId: v.id("customers"),
    siteId: v.optional(v.id("maintenanceSites")),
    label: v.string(),
    months: linkMonths,
  },
  returns: v.id("customerLinks"),
  handler: async (ctx, args) => await createLink(ctx, ctx.user, args),
});

export const extend = ordensMutation({
  args: { linkId: v.id("customerLinks"), months: linkMonths },
  returns: v.null(),
  handler: async (ctx, args) => {
    await extendLink(ctx, ctx.user, args);
    return null;
  },
});

export const revoke = ordensMutation({
  args: { linkId: v.id("customerLinks") },
  returns: v.null(),
  handler: async (ctx, args) => {
    await revokeLink(ctx, ctx.user, args.linkId);
    return null;
  },
});

export const requests = ordensQuery({
  args: {},
  returns: v.object({ open: v.array(requestRowValidator), handled: v.array(requestRowValidator) }),
  handler: async (ctx) => await listRequests(ctx),
});

export const scheduleVisit = ordensMutation({
  args: {
    requestId: v.id("customerRequests"),
    type: serviceOrderType,
    customerId: v.id("customers"),
    siteId: v.optional(v.id("maintenanceSites")),
    address: v.optional(v.string()),
    description: v.optional(v.string()),
    technicianId: v.optional(v.id("users")),
    scheduledFor: v.number(),
    formId: v.optional(v.id("serviceOrderForms")),
  },
  returns: v.id("serviceOrders"),
  handler: async (ctx, { requestId, ...input }) =>
    await scheduleRequest(ctx, ctx.user, requestId, input),
});

export const closeWithReply = ordensMutation({
  args: { requestId: v.id("customerRequests"), reply: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    await closeRequest(ctx, ctx.user, args);
    return null;
  },
});
