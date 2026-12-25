import { v } from "convex/values";
import { packable, packedArg, packedOr } from "./lib/packedResult";
import {
  ordensMutation,
  ordensOuCampoMutation,
  ordensOuCampoQuery,
  ordensQuery,
} from "./lib/rbac";
import { listMessages, messageRowValidator, sendMessage } from "./model/serviceOrders/messages";
import {
  cancelOrder,
  createOrder,
  linkCustomer,
  listOrders,
  listPendingOrders,
  listTechnicians,
  resolvePending,
  updateScheduledOrder,
} from "./model/serviceOrders/office";
import {
  getOrderDetail,
  orderDetailValidator,
  orderRowValidator,
} from "./model/serviceOrders/orders";
import { serviceOrderStatus, serviceOrderType } from "./schema/serviceOrders";

// Ordens de serviço (OS) de manutenção pelo lado do escritório, e o que ele
// divide com o técnico (a OS e a conversa dela). O atendimento em campo fica em
// `serviceOrdersField.ts`.

export const list = ordensQuery({
  args: {
    // Período em ms: [from, to).
    from: v.number(),
    to: v.number(),
    technicianId: v.optional(v.id("users")),
    customerId: v.optional(v.id("customers")),
    type: v.optional(serviceOrderType),
    status: v.optional(serviceOrderStatus),
    ...packedArg,
  },
  returns: packable(v.object({ orders: v.array(orderRowValidator), truncated: v.boolean() })),
  handler: async (ctx, { packed, ...args }) => packedOr(packed, await listOrders(ctx, args)),
});

/** OS que terminaram com pendência ainda aberta. */
export const listPending = ordensQuery({
  args: packedArg,
  returns: packable(v.array(orderRowValidator)),
  handler: async (ctx, { packed }) => packedOr(packed, await listPendingOrders(ctx)),
});

export const technicians = ordensQuery({
  args: {},
  returns: v.array(v.object({ _id: v.id("users"), name: v.string() })),
  handler: async (ctx) => await listTechnicians(ctx),
});

export const create = ordensMutation({
  args: {
    type: serviceOrderType,
    customerId: v.id("customers"),
    // Sem ele, vale o único local do cliente; com vários, a OS fica sem local.
    siteId: v.optional(v.id("maintenanceSites")),
    address: v.optional(v.string()),
    description: v.optional(v.string()),
    technicianId: v.optional(v.id("users")),
    scheduledFor: v.number(),
    formId: v.optional(v.id("serviceOrderForms")),
  },
  returns: v.id("serviceOrders"),
  handler: async (ctx, args) => await createOrder(ctx, ctx.user, args),
});

export const updateScheduled = ordensMutation({
  args: {
    orderId: v.id("serviceOrders"),
    siteId: v.optional(v.id("maintenanceSites")),
    address: v.optional(v.string()),
    description: v.optional(v.string()),
    technicianId: v.union(v.id("users"), v.null()),
    scheduledFor: v.number(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    await updateScheduledOrder(ctx, ctx.user, args);
    return null;
  },
});

export const cancel = ordensMutation({
  args: { orderId: v.id("serviceOrders"), reason: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    await cancelOrder(ctx, ctx.user, args);
    return null;
  },
});

export const resolvePendingNote = ordensMutation({
  args: { orderId: v.id("serviceOrders") },
  returns: v.null(),
  handler: async (ctx, args) => {
    await resolvePending(ctx, ctx.user, args.orderId);
    return null;
  },
});

/** Liga ao cadastro a OS aberta em campo com um cliente digitado. */
export const linkToCustomer = ordensMutation({
  args: {
    orderId: v.id("serviceOrders"),
    customerId: v.id("customers"),
    siteId: v.optional(v.id("maintenanceSites")),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    await linkCustomer(ctx, ctx.user, args);
    return null;
  },
});

// ---------------------------------------------------------------------------
// Escritório e técnico designado
// ---------------------------------------------------------------------------

export const get = ordensOuCampoQuery({
  args: { orderId: v.id("serviceOrders") },
  returns: v.union(orderDetailValidator, v.null()),
  handler: async (ctx, args) => await getOrderDetail(ctx, ctx.user, args.orderId),
});

export const messages = ordensOuCampoQuery({
  args: { orderId: v.id("serviceOrders") },
  returns: v.array(messageRowValidator),
  handler: async (ctx, args) => await listMessages(ctx, ctx.user, args.orderId),
});

export const postMessage = ordensOuCampoMutation({
  args: { orderId: v.id("serviceOrders"), text: v.string() },
  returns: v.id("serviceOrderMessages"),
  handler: async (ctx, args) => await sendMessage(ctx, ctx.user, args),
});
