import { v } from "convex/values";
import { packable, packedArg, packedOr } from "./lib/packedResult";
import { ordensCampoMutation, ordensCampoQuery } from "./lib/rbac";
import { customerHistory, customerHistoryValidator } from "./model/serviceOrders/customerHistory";
import {
  checkInVisit,
  completeVisit,
  equipmentCheckInput,
  fieldCatalog,
  myAgenda,
  openOrderValidator,
} from "./model/serviceOrders/field";
import { formRowValidator } from "./model/serviceOrders/forms";
import { orderRowValidator } from "./model/serviceOrders/orders";
import {
  formAnswer,
  serviceOrderOutcome,
  serviceOrderType,
  signature,
  visitPoint,
  visitProblem,
} from "./schema/serviceOrders";

// Ordens de serviço pelo app do técnico (acesso `ordens.campo`).

const visitIdentity = {
  // Gerado no aparelho; reenviar a mesma visita não duplica a OS.
  clientId: v.string(),
  orderId: v.optional(v.id("serviceOrders")),
  type: serviceOrderType,
  customerId: v.optional(v.id("customers")),
  customerName: v.optional(v.string()),
  address: v.optional(v.string()),
};

export const agenda = ordensCampoQuery({
  args: packedArg,
  returns: packable(v.object({
    open: v.array(openOrderValidator),
    recent: v.array(orderRowValidator),
  })),
  handler: async (ctx, { packed }) => packedOr(packed, await myAgenda(ctx, ctx.user)),
});

/** Clientes (nome e endereço) e formulários, que o app guarda para usar sem sinal. */
export const catalog = ordensCampoQuery({
  args: packedArg,
  returns: packable(v.object({
    customers: v.array(
      v.object({
        _id: v.id("customers"),
        name: v.string(),
        address: v.union(v.string(), v.null()),
      })
    ),
    forms: v.array(formRowValidator),
  })),
  handler: async (ctx, { packed }) => packedOr(packed, await fieldCatalog(ctx)),
});

/** Um cliente antes do check-in: visitas anteriores, pendências e equipamentos. */
export const customer = ordensCampoQuery({
  args: { customerId: v.id("customers") },
  returns: v.union(customerHistoryValidator, v.null()),
  handler: async (ctx, { customerId }) => await customerHistory(ctx, ctx.user, customerId),
});

export const generateUploadUrl = ordensCampoMutation({
  args: {},
  returns: v.string(),
  handler: async (ctx) => await ctx.storage.generateUploadUrl(),
});

export const checkIn = ordensCampoMutation({
  args: { ...visitIdentity, checkIn: visitPoint },
  returns: v.id("serviceOrders"),
  handler: async (ctx, args) => await checkInVisit(ctx, ctx.user, args),
});

export const complete = ordensCampoMutation({
  args: {
    ...visitIdentity,
    checkIn: visitPoint,
    checkOut: visitPoint,
    formId: v.optional(v.id("serviceOrderForms")),
    answers: v.array(formAnswer),
    equipmentChecks: v.array(equipmentCheckInput),
    problems: v.optional(v.array(visitProblem)),
    report: v.optional(v.string()),
    outcome: serviceOrderOutcome,
    pendingNote: v.optional(v.string()),
    technicianSignature: v.optional(signature),
    customerSignature: v.optional(signature),
  },
  returns: v.id("serviceOrders"),
  handler: async (ctx, args) => await completeVisit(ctx, ctx.user, args),
});
