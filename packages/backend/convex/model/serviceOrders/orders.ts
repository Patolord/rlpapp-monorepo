import { v, type Infer } from "convex/values";
import { formatServiceOrderNumber } from "@rlpapp/shared/manutencao/serviceOrders";
import { visitTitle } from "@rlpapp/shared/manutencao/sites";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { hasPermission } from "../../lib/rbac";
import { notFound, ruleViolation } from "../../lib/domainErrors";
import {
  formAnswer,
  pmocActivityResult,
  serviceOrderOutcome,
  serviceOrderStatus,
  serviceOrderType,
  signature,
  visitPoint,
} from "../../schema/serviceOrders";
import { externalRefOf, externalRefReturnFields } from "../kernel/externalRef";
import { formRowValidator, toFormRow } from "./forms";

// Leitura e numeração das OS, usadas pelo escritório e pelo app do técnico.

const MAX_CHECKS = 200;

export const orderRowValidator = v.object({
  _id: v.id("serviceOrders"),
  number: v.number(),
  type: serviceOrderType,
  status: serviceOrderStatus,
  customerId: v.union(v.id("customers"), v.null()),
  customerName: v.string(),
  siteId: v.union(v.id("maintenanceSites"), v.null()),
  siteName: v.union(v.string(), v.null()),
  address: v.union(v.string(), v.null()),
  description: v.union(v.string(), v.null()),
  technicianId: v.union(v.id("users"), v.null()),
  technicianName: v.union(v.string(), v.null()),
  date: v.number(),
  scheduledFor: v.union(v.number(), v.null()),
  checkIn: v.union(visitPoint, v.null()),
  checkOut: v.union(visitPoint, v.null()),
  outcome: v.union(serviceOrderOutcome, v.null()),
  pendingNote: v.union(v.string(), v.null()),
  pendingOpen: v.boolean(),
  planId: v.union(v.id("maintenancePlans"), v.null()),
  competence: v.union(v.string(), v.null()),
  reportSentAt: v.union(v.number(), v.null()),
  // De onde veio uma visita importada ("AUVO") e o número dela lá.
  ...externalRefReturnFields,
});
export type OrderRow = Infer<typeof orderRowValidator>;

export const photoValidator = v.object({ _id: v.id("_storage"), url: v.string() });

export const equipmentCheckValidator = v.object({
  equipmentId: v.id("maintenancePlanEquipment"),
  equipmentLabel: v.string(),
  environment: v.union(v.string(), v.null()),
  results: v.array(pmocActivityResult),
  note: v.union(v.string(), v.null()),
  photos: v.array(photoValidator),
});

export const problemValidator = v.object({
  description: v.string(),
  equipment: v.union(v.string(), v.null()),
  stopped: v.boolean(),
  photos: v.array(photoValidator),
});

export const orderDetailValidator = v.object({
  ...orderRowValidator.fields,
  form: v.union(formRowValidator, v.null()),
  answers: v.array(formAnswer),
  photos: v.array(photoValidator),
  report: v.union(v.string(), v.null()),
  technicianSignature: v.union(signature, v.null()),
  customerSignature: v.union(signature, v.null()),
  equipmentChecks: v.array(equipmentCheckValidator),
  problems: v.array(problemValidator),
  planName: v.union(v.string(), v.null()),
  // Orientações do local para o técnico. Internas: não vão no relatório do cliente.
  siteNotes: v.union(v.string(), v.null()),
  pendingResolvedAt: v.union(v.number(), v.null()),
  pendingResolvedByName: v.union(v.string(), v.null()),
  canceledAt: v.union(v.number(), v.null()),
  cancelReason: v.union(v.string(), v.null()),
  createdByName: v.string(),
  createdAt: v.number(),
});
export type OrderDetail = Infer<typeof orderDetailValidator>;

export function orderLabel(order: Pick<Doc<"serviceOrders">, "number" | "customerName" | "siteName">): string {
  return `${formatServiceOrderNumber(order.number)} · ${visitTitle(order)}`;
}

/** Próximo número. Duas OS abertas ao mesmo tempo não repetem: o Convex refaz a que perdeu. */
export async function nextOrderNumber(ctx: MutationCtx): Promise<number> {
  const last = await ctx.db.query("serviceOrders").withIndex("by_number").order("desc").first();
  return (last?.number ?? 0) + 1;
}

export async function loadOrder(
  ctx: QueryCtx,
  orderId: Id<"serviceOrders">
): Promise<Doc<"serviceOrders">> {
  const order = await ctx.db.get("serviceOrders", orderId);
  if (!order) throw notFound("Ordem de serviço não encontrada");
  return order;
}

/** O escritório vê todas as OS; o técnico, só as dele e enquanto tiver o acesso. */
export function canSeeOrder(user: Doc<"users">, order: Doc<"serviceOrders">): boolean {
  if (hasPermission(user, "ordens.read")) return true;
  return order.technicianId === user._id && hasPermission(user, "ordens.campo");
}

export async function loadVisibleOrder(
  ctx: QueryCtx,
  user: Doc<"users">,
  orderId: Id<"serviceOrders">
): Promise<Doc<"serviceOrders">> {
  const order = await loadOrder(ctx, orderId);
  if (!canSeeOrder(user, order)) throw notFound("Ordem de serviço não encontrada");
  return order;
}

/** Usuário que pode atender OS, conferido antes de designar. */
export async function requireTechnician(
  ctx: QueryCtx,
  userId: Id<"users">
): Promise<Doc<"users">> {
  const technician = await ctx.db.get("users", userId);
  if (!technician || !technician.isActive || !hasPermission(technician, "ordens.campo")) {
    throw ruleViolation("Este usuário não atende ordens de serviço. Libere o acesso em Usuários.");
  }
  return technician;
}

export type UserNames = Map<Id<"users">, string>;

export async function userName(
  ctx: QueryCtx,
  names: UserNames,
  userId: Id<"users">
): Promise<string> {
  const cached = names.get(userId);
  if (cached !== undefined) return cached;
  const user = await ctx.db.get("users", userId);
  const name = user?.name ?? "Usuário removido";
  names.set(userId, name);
  return name;
}

/** Quem atendeu; numa visita importada, pode ser alguém sem usuário no app. */
export async function technicianNameOf(
  ctx: QueryCtx,
  names: UserNames,
  order: Pick<Doc<"serviceOrders">, "technicianId" | "importedTechnician">
): Promise<string | null> {
  if (order.technicianId) return await userName(ctx, names, order.technicianId);
  return order.importedTechnician ?? null;
}

export async function toOrderRow(
  ctx: QueryCtx,
  order: Doc<"serviceOrders">,
  names: UserNames
): Promise<OrderRow> {
  return {
    _id: order._id,
    number: order.number,
    type: order.type,
    status: order.status,
    customerId: order.customerId ?? null,
    customerName: order.customerName,
    siteId: order.siteId ?? null,
    siteName: order.siteName ?? null,
    address: order.address ?? null,
    description: order.description ?? null,
    technicianId: order.technicianId ?? null,
    technicianName: await technicianNameOf(ctx, names, order),
    date: order.date,
    scheduledFor: order.scheduledFor ?? null,
    checkIn: order.checkIn ?? null,
    checkOut: order.checkOut ?? null,
    outcome: order.outcome ?? null,
    pendingNote: order.pendingNote ?? null,
    pendingOpen: order.pendingOpen,
    planId: order.planId ?? null,
    competence: order.competence ?? null,
    reportSentAt: order.reportSent?.at ?? null,
    ...externalRefOf(order),
  };
}

export async function toOrderRows(
  ctx: QueryCtx,
  orders: Doc<"serviceOrders">[]
): Promise<OrderRow[]> {
  const names: UserNames = new Map();
  const rows: OrderRow[] = [];
  for (const order of orders) rows.push(await toOrderRow(ctx, order, names));
  return rows;
}

export async function photoLinks(ctx: QueryCtx, photoIds: Id<"_storage">[]) {
  const photos = [];
  for (const photoId of photoIds) {
    const url = await ctx.storage.getUrl(photoId);
    if (url) photos.push({ _id: photoId, url });
  }
  return photos;
}

export async function loadEquipmentChecks(
  ctx: QueryCtx,
  orderId: Id<"serviceOrders">
): Promise<Doc<"serviceOrderEquipmentChecks">[]> {
  return await ctx.db
    .query("serviceOrderEquipmentChecks")
    .withIndex("by_orderId", (q) => q.eq("orderId", orderId))
    .take(MAX_CHECKS);
}

export async function getOrderDetail(
  ctx: QueryCtx,
  user: Doc<"users">,
  orderId: Id<"serviceOrders">
): Promise<OrderDetail | null> {
  const order = await ctx.db.get("serviceOrders", orderId);
  if (!order || !canSeeOrder(user, order)) return null;
  return await toOrderDetail(ctx, order);
}

/** A OS inteira, sem conferir quem pede: quem chama já decidiu que pode ver. */
export async function toOrderDetail(
  ctx: QueryCtx,
  order: Doc<"serviceOrders">
): Promise<OrderDetail> {
  const names: UserNames = new Map();
  const form = order.formId ? await ctx.db.get("serviceOrderForms", order.formId) : null;
  const plan = order.planId ? await ctx.db.get("maintenancePlans", order.planId) : null;
  const site = order.siteId ? await ctx.db.get("maintenanceSites", order.siteId) : null;
  const answers = order.answers ?? [];
  const checks = await loadEquipmentChecks(ctx, order._id);
  const equipmentChecks: OrderDetail["equipmentChecks"] = [];
  for (const check of checks) {
    equipmentChecks.push({
      equipmentId: check.equipmentId,
      equipmentLabel: check.equipmentLabel,
      environment: check.environment ?? null,
      results: check.results,
      note: check.note ?? null,
      photos: await photoLinks(ctx, check.photoIds),
    });
  }
  const problems: OrderDetail["problems"] = [];
  for (const { description, equipment, stopped, photoIds } of order.problems ?? []) {
    problems.push({
      description,
      equipment: equipment ?? null,
      stopped,
      photos: await photoLinks(ctx, photoIds),
    });
  }
  return {
    ...(await toOrderRow(ctx, order, names)),
    form: form ? toFormRow(form) : null,
    answers,
    photos: await photoLinks(
      ctx,
      answers.flatMap((answer) => answer.photoIds ?? [])
    ),
    report: order.report ?? null,
    technicianSignature: order.technicianSignature ?? null,
    customerSignature: order.customerSignature ?? null,
    equipmentChecks,
    problems,
    planName: plan?.name ?? null,
    siteNotes: site?.notes ?? null,
    pendingResolvedAt: order.pendingResolvedAt ?? null,
    pendingResolvedByName: order.pendingResolvedByUserId
      ? await userName(ctx, names, order.pendingResolvedByUserId)
      : null,
    canceledAt: order.canceledAt ?? null,
    cancelReason: order.cancelReason ?? null,
    createdByName: await userName(ctx, names, order.createdByUserId),
    createdAt: order.createdAt,
  };
}
