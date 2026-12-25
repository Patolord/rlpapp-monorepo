import type {
  ServiceOrderStatus,
  ServiceOrderType,
} from "@rlpapp/shared/manutencao/serviceOrders";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { logAudit } from "../../lib/audit";
import { hasPermission } from "../../lib/rbac";
import { notFound, ruleViolation } from "../../lib/domainErrors";
import { isValidTimestamp } from "../kernel/timestamp";
import { cleanBlock, cleanLine } from "./input";
import { notifyAssigned, notifyCanceled } from "./notices";
import { wantPlace } from "./places";
import { BACK_TO_DRAFT } from "./repairQuoteContent";
import { rememberVisit, resolveSite, siteAfterEdit } from "./sites";
import {
  loadOrder,
  nextOrderNumber,
  orderLabel,
  requireTechnician,
  toOrderRows,
  type OrderRow,
} from "./orders";

// OS pelo lado do escritório: agenda, histórico, pendências e abertura.

/** Teto de OS lidas por período (a RLP faz perto de 50 por mês). */
const PERIOD_LIMIT = 1000;
const PENDING_LIMIT = 300;
const MAX_ACTIVE_USERS = 1000;
const MAX_QUOTES_PER_ORDER = 20;

export type OrderFilters = {
  from: number;
  to: number;
  technicianId?: Id<"users">;
  customerId?: Id<"customers">;
  type?: ServiceOrderType;
  status?: ServiceOrderStatus;
};

/** OS do período, da mais nova para a mais antiga. `truncated`: havia mais que o teto. */
export async function listOrders(
  ctx: QueryCtx,
  filters: OrderFilters
): Promise<{ orders: OrderRow[]; truncated: boolean }> {
  const { from, to, customerId } = filters;
  const found = customerId
    ? await ctx.db
        .query("serviceOrders")
        .withIndex("by_customerId_and_date", (q) =>
          q.eq("customerId", customerId).gte("date", from).lt("date", to)
        )
        .order("desc")
        .take(PERIOD_LIMIT + 1)
    : await ctx.db
        .query("serviceOrders")
        .withIndex("by_date", (q) => q.gte("date", from).lt("date", to))
        .order("desc")
        .take(PERIOD_LIMIT + 1);
  const orders = found
    .slice(0, PERIOD_LIMIT)
    .filter(
      (order) =>
        (!filters.technicianId || order.technicianId === filters.technicianId) &&
        (!filters.type || order.type === filters.type) &&
        (!filters.status || order.status === filters.status)
    );
  return { orders: await toOrderRows(ctx, orders), truncated: found.length > PERIOD_LIMIT };
}

/** OS que terminaram com pendência ainda não resolvida, das mais antigas para as novas. */
export async function listPendingOrders(ctx: QueryCtx): Promise<OrderRow[]> {
  const orders = await ctx.db
    .query("serviceOrders")
    .withIndex("by_pendingOpen_and_date", (q) => q.eq("pendingOpen", true))
    .take(PENDING_LIMIT);
  return await toOrderRows(ctx, orders);
}

/** Quem pode atender uma OS (acesso "Atender ordens de serviço no app"). */
export async function listTechnicians(
  ctx: QueryCtx
): Promise<{ _id: Id<"users">; name: string }[]> {
  const users = await ctx.db
    .query("users")
    .withIndex("by_active", (q) => q.eq("isActive", true))
    .take(MAX_ACTIVE_USERS);
  return users
    .filter((user) => hasPermission(user, "ordens.campo"))
    .map((user) => ({ _id: user._id, name: user.name }))
    .sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
}

export async function requireCustomer(
  ctx: QueryCtx,
  customerId: Id<"customers">
): Promise<Doc<"customers">> {
  const customer = await ctx.db.get("customers", customerId);
  if (!customer) throw notFound("Cliente não encontrado");
  return customer;
}

async function requireActiveForm(ctx: QueryCtx, formId: Id<"serviceOrderForms">): Promise<void> {
  const form = await ctx.db.get("serviceOrderForms", formId);
  if (!form || !form.active) throw notFound("Formulário não encontrado");
}

function requireSchedule(scheduledFor: number): number {
  if (!isValidTimestamp(scheduledFor)) throw ruleViolation("Informe a data da visita");
  return scheduledFor;
}

export async function createOrder(
  ctx: MutationCtx,
  user: Doc<"users">,
  input: {
    type: ServiceOrderType;
    customerId: Id<"customers">;
    siteId?: Id<"maintenanceSites">;
    address?: string;
    description?: string;
    technicianId?: Id<"users">;
    scheduledFor: number;
    formId?: Id<"serviceOrderForms">;
    /** OS do reparo que o cliente aprovou. */
    repairQuoteId?: Id<"repairQuotes">;
  }
): Promise<Id<"serviceOrders">> {
  if (input.type === "pmoc") throw ruleViolation("A OS de PMOC sai do plano do cliente");
  const customer = await requireCustomer(ctx, input.customerId);
  if (input.technicianId) await requireTechnician(ctx, input.technicianId);
  if (input.formId) await requireActiveForm(ctx, input.formId);
  const scheduledFor = requireSchedule(input.scheduledFor);
  const address = cleanLine(input.address, 200, "Endereço");
  const site = await resolveSite(ctx, user, customer, { siteId: input.siteId, address });
  const now = Date.now();
  const orderId = await ctx.db.insert("serviceOrders", {
    number: await nextOrderNumber(ctx),
    type: input.type,
    status: "scheduled",
    customerId: customer._id,
    customerName: customer.name,
    siteId: site?._id,
    siteName: site?.name,
    address: address || site?.address || customer.address,
    description: cleanBlock(input.description, 2000, "Descrição") || undefined,
    technicianId: input.technicianId,
    scheduledFor,
    date: scheduledFor,
    formId: input.formId,
    repairQuoteId: input.repairQuoteId,
    pendingOpen: false,
    createdByUserId: user._id,
    createdAt: now,
    updatedAt: now,
  });
  const order = await loadOrder(ctx, orderId);
  await logAudit(ctx, user, {
    action: "service_order.create",
    tableName: "serviceOrders",
    recordId: orderId,
    entityLabel: orderLabel(order),
  });
  await wantPlace(ctx, order.address);
  await notifyAssigned(ctx, order, user._id);
  return orderId;
}

/** Remarca, troca o técnico ou corrige uma OS que ainda não começou. */
export async function updateScheduledOrder(
  ctx: MutationCtx,
  user: Doc<"users">,
  input: {
    orderId: Id<"serviceOrders">;
    /** Ausente: continua no mesmo local. */
    siteId?: Id<"maintenanceSites">;
    address?: string;
    description?: string;
    technicianId: Id<"users"> | null;
    scheduledFor: number;
  }
): Promise<void> {
  const order = await loadOrder(ctx, input.orderId);
  if (order.status !== "scheduled") {
    throw ruleViolation("Só dá para alterar uma OS que ainda não começou");
  }
  if (input.technicianId) await requireTechnician(ctx, input.technicianId);
  const scheduledFor = requireSchedule(input.scheduledFor);
  if (input.siteId && !order.customerId) throw ruleViolation("Vincule antes o cliente desta OS");
  if (input.siteId && input.siteId !== order.siteId && (order.planId || order.routineId)) {
    throw ruleViolation("O local desta OS vem do plano ou da rotina");
  }
  const site = await siteAfterEdit(ctx, order, input.siteId);
  const address = cleanLine(input.address, 200, "Endereço") || site?.address;
  await ctx.db.patch("serviceOrders", order._id, {
    siteId: site?._id,
    siteName: site?.name,
    address,
    description: cleanBlock(input.description, 2000, "Descrição") || undefined,
    technicianId: input.technicianId ?? undefined,
    scheduledFor,
    date: scheduledFor,
    updatedAt: Date.now(),
  });
  await logAudit(ctx, user, {
    action: "service_order.update",
    tableName: "serviceOrders",
    recordId: order._id,
    entityLabel: orderLabel(order),
  });
  await wantPlace(ctx, address);
  const moved = order.scheduledFor !== scheduledFor;
  if (moved || order.technicianId !== (input.technicianId ?? undefined)) {
    await notifyAssigned(ctx, await loadOrder(ctx, order._id), user._id);
  }
}

export async function cancelOrder(
  ctx: MutationCtx,
  user: Doc<"users">,
  input: { orderId: Id<"serviceOrders">; reason: string }
): Promise<void> {
  const order = await loadOrder(ctx, input.orderId);
  if (order.status === "completed") throw ruleViolation("Esta OS já foi concluída");
  if (order.status === "canceled") return;
  const reason = cleanLine(input.reason, 300, "Motivo");
  if (!reason) throw ruleViolation("Diga o motivo do cancelamento");
  const now = Date.now();
  await ctx.db.patch("serviceOrders", order._id, {
    status: "canceled",
    canceledAt: now,
    cancelReason: reason,
    updatedAt: now,
  });
  await logAudit(ctx, user, {
    action: "service_order.cancel",
    tableName: "serviceOrders",
    recordId: order._id,
    entityLabel: orderLabel(order),
    details: reason,
  });
  await notifyCanceled(ctx, order, reason, user._id);
}

export async function resolvePending(
  ctx: MutationCtx,
  user: Doc<"users">,
  orderId: Id<"serviceOrders">
): Promise<void> {
  const order = await loadOrder(ctx, orderId);
  if (!order.pendingOpen) return;
  const now = Date.now();
  await ctx.db.patch("serviceOrders", orderId, {
    pendingOpen: false,
    pendingResolvedAt: now,
    pendingResolvedByUserId: user._id,
    updatedAt: now,
  });
  await logAudit(ctx, user, {
    action: "service_order.resolve_pending",
    tableName: "serviceOrders",
    recordId: orderId,
    entityLabel: orderLabel(order),
  });
}

/** Liga ao cadastro a OS que o técnico abriu com um cliente digitado. */
export async function linkCustomer(
  ctx: MutationCtx,
  user: Doc<"users">,
  input: {
    orderId: Id<"serviceOrders">;
    customerId: Id<"customers">;
    siteId?: Id<"maintenanceSites">;
  }
): Promise<void> {
  const order = await loadOrder(ctx, input.orderId);
  if (order.planId) throw ruleViolation("O cliente desta OS vem do plano de PMOC");
  const customer = await requireCustomer(ctx, input.customerId);
  const site = await resolveSite(ctx, user, customer, {
    siteId: input.siteId,
    address: order.address,
  });
  if (site && order.status === "completed") await rememberVisit(ctx, site._id, order.date);
  await ctx.db.patch("serviceOrders", order._id, {
    customerId: customer._id,
    customerName: customer.name,
    siteId: site?._id,
    siteName: site?.name,
    address: order.address ?? site?.address ?? customer.address,
    updatedAt: Date.now(),
  });
  const quotes = await ctx.db
    .query("repairQuotes")
    .withIndex("by_orderId", (q) => q.eq("orderId", order._id))
    .take(MAX_QUOTES_PER_ORDER);
  for (const quote of quotes) {
    // O que o cliente respondeu fica no nome de quem respondeu.
    if (quote.customerId === customer._id || quote.decision) continue;
    await ctx.db.patch("repairQuotes", quote._id, {
      // Aprovado para outro cliente: precisa de nova aprovação e de outro link.
      ...(quote.customerId && {
        ...BACK_TO_DRAFT,
        updatedAt: Math.max(Date.now(), quote.updatedAt + 1),
      }),
      customerId: customer._id,
      customerName: customer.name,
      address: quote.address ?? customer.address,
    });
  }
  await logAudit(ctx, user, {
    action: "service_order.link_customer",
    tableName: "serviceOrders",
    recordId: order._id,
    entityLabel: orderLabel(order),
    details: customer.name,
  });
}
