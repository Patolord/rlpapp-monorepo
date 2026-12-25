import { v, type Infer } from "convex/values";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { logAudit } from "../../lib/audit";
import { ruleViolation } from "../../lib/domainErrors";
import {
  formAnswer,
  reportChannel,
  serviceOrderOutcome,
  serviceOrderStatus,
  serviceOrderType,
  signature,
} from "../../schema/serviceOrders";
import { formRowValidator } from "./forms";
import { cleanLine } from "./input";
import { equipmentCheckValidator, loadOrder, orderLabel, toOrderDetail, userName } from "./orders";

// O relatório da visita para o cliente: um link que abre sem entrar no app. O
// sistema prepara o texto e o link; quem manda é sempre uma pessoa, que depois
// marca como enviado.

const MAX_CONTACTS = 50;
const TOKEN = /^[0-9a-f]{64}$/;

/** O que o cliente vê: a visita, sem a conversa interna, o GPS nem quem abriu a OS. */
export const customerReportValidator = v.object({
  number: v.number(),
  type: serviceOrderType,
  status: serviceOrderStatus,
  customerName: v.string(),
  siteName: v.union(v.string(), v.null()),
  address: v.union(v.string(), v.null()),
  technicianName: v.union(v.string(), v.null()),
  checkIn: v.union(v.object({ at: v.number() }), v.null()),
  checkOut: v.union(v.object({ at: v.number() }), v.null()),
  outcome: v.union(serviceOrderOutcome, v.null()),
  form: v.union(formRowValidator, v.null()),
  answers: v.array(formAnswer),
  photos: v.array(v.object({ _id: v.id("_storage"), url: v.string() })),
  report: v.union(v.string(), v.null()),
  pendingNote: v.union(v.string(), v.null()),
  pendingResolvedAt: v.union(v.number(), v.null()),
  technicianSignature: v.union(signature, v.null()),
  customerSignature: v.union(signature, v.null()),
  equipmentChecks: v.array(equipmentCheckValidator),
  planName: v.union(v.string(), v.null()),
  competence: v.union(v.string(), v.null()),
});

export async function openCustomerReport(
  ctx: QueryCtx,
  token: string
): Promise<Infer<typeof customerReportValidator> | null> {
  if (!TOKEN.test(token)) return null;
  const order = await ctx.db
    .query("serviceOrders")
    .withIndex("by_reportToken", (q) => q.eq("reportToken", token))
    .first();
  if (!order || order.status !== "completed") return null;
  const detail = await toOrderDetail(ctx, order);
  return {
    number: detail.number,
    type: detail.type,
    status: detail.status,
    customerName: detail.customerName,
    siteName: detail.siteName,
    address: detail.address,
    technicianName: detail.technicianName,
    checkIn: detail.checkIn && { at: detail.checkIn.at },
    checkOut: detail.checkOut && { at: detail.checkOut.at },
    outcome: detail.outcome,
    form: detail.form,
    answers: detail.answers,
    photos: detail.photos,
    report: detail.report,
    pendingNote: detail.pendingNote,
    pendingResolvedAt: detail.pendingResolvedAt,
    technicianSignature: detail.technicianSignature,
    customerSignature: detail.customerSignature,
    equipmentChecks: detail.equipmentChecks,
    planName: detail.planName,
    competence: detail.competence,
  };
}

export const reportDeliveryValidator = v.object({
  hasLink: v.boolean(),
  sent: v.union(
    v.object({
      at: v.number(),
      byName: v.string(),
      channel: reportChannel,
      to: v.union(v.string(), v.null()),
    }),
    v.null()
  ),
  /** O cadastro do cliente e os contatos dele que têm telefone ou e-mail. */
  recipients: v.array(
    v.object({
      name: v.string(),
      role: v.union(v.string(), v.null()),
      phone: v.union(v.string(), v.null()),
      email: v.union(v.string(), v.null()),
    })
  ),
});

export async function reportDelivery(
  ctx: QueryCtx,
  orderId: Id<"serviceOrders">
): Promise<Infer<typeof reportDeliveryValidator>> {
  const order = await loadOrder(ctx, orderId);
  const { customerId, reportSent: sent } = order;
  const customer = customerId ? await ctx.db.get("customers", customerId) : null;
  const contacts = customerId
    ? await ctx.db
        .query("customerContacts")
        .withIndex("by_customer", (q) => q.eq("customerId", customerId))
        .take(MAX_CONTACTS)
    : [];
  const people = [
    ...contacts
      .filter((contact) => contact.active !== false)
      .map(({ name, role, phone, email }) => ({ name, role, phone, email })),
    ...(customer
      ? [{ name: customer.name, role: "Cadastro do cliente", phone: customer.phone, email: customer.email }]
      : []),
  ];
  return {
    hasLink: order.reportToken !== undefined,
    sent: sent
      ? {
          at: sent.at,
          byName: await userName(ctx, new Map(), sent.byUserId),
          channel: sent.channel,
          to: sent.to ?? null,
        }
      : null,
    recipients: people
      .filter((person) => person.phone || person.email)
      .map((person) => ({
        name: person.name,
        role: person.role ?? null,
        phone: person.phone ?? null,
        email: person.email ?? null,
      })),
  };
}

function newReportToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function loadCompleted(
  ctx: QueryCtx,
  orderId: Id<"serviceOrders">
): Promise<Doc<"serviceOrders">> {
  const order = await loadOrder(ctx, orderId);
  if (order.status !== "completed") {
    throw ruleViolation("O relatório só vai para o cliente depois da visita concluída");
  }
  return order;
}

/** O token do link; pedir de novo devolve o mesmo. */
export async function createReportLink(
  ctx: MutationCtx,
  user: Doc<"users">,
  orderId: Id<"serviceOrders">
): Promise<string> {
  const order = await loadCompleted(ctx, orderId);
  if (order.reportToken) return order.reportToken;
  const reportToken = newReportToken();
  await ctx.db.patch("serviceOrders", orderId, { reportToken });
  await logAudit(ctx, user, {
    action: "service_order.report_link",
    tableName: "serviceOrders",
    recordId: orderId,
    entityLabel: orderLabel(order),
    details: "Link do relatório criado",
  });
  return reportToken;
}

/** O link que já saiu para de abrir; o próximo envio cria outro. */
export async function revokeReportLink(
  ctx: MutationCtx,
  user: Doc<"users">,
  orderId: Id<"serviceOrders">
): Promise<void> {
  const order = await loadOrder(ctx, orderId);
  if (!order.reportToken) return;
  await ctx.db.patch("serviceOrders", orderId, { reportToken: undefined });
  await logAudit(ctx, user, {
    action: "service_order.report_link",
    tableName: "serviceOrders",
    recordId: orderId,
    entityLabel: orderLabel(order),
    details: "Link do relatório desativado",
  });
}

export async function markReportSent(
  ctx: MutationCtx,
  user: Doc<"users">,
  input: {
    orderId: Id<"serviceOrders">;
    channel: Infer<typeof reportChannel>;
    to?: string;
  }
): Promise<void> {
  const order = await loadCompleted(ctx, input.orderId);
  const to = cleanLine(input.to, 120, "Destinatário") || undefined;
  await ctx.db.patch("serviceOrders", order._id, {
    reportSent: { at: Date.now(), byUserId: user._id, channel: input.channel, to },
  });
  await logAudit(ctx, user, {
    action: "service_order.report_sent",
    tableName: "serviceOrders",
    recordId: order._id,
    entityLabel: orderLabel(order),
    details: to,
  });
}
