import { v, type Infer } from "convex/values";
import type { ServiceOrderType } from "@rlpapp/shared/manutencao/serviceOrders";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { logAudit } from "../../lib/audit";
import { notFound, ruleViolation } from "../../lib/domainErrors";
import { customerRequestStatus, serviceOrderStatus } from "../../schema/serviceOrders";
import { activeUsersWithPermission, notify } from "../notifications/notify";
import { openScope, scopeEquipment } from "./customerPage";
import { cleanBlock, cleanLine } from "./input";
import { createOrder } from "./office";
import { userName, type UserNames } from "./orders";
import { siteOptionValidator, toSiteOption } from "./sites";

// Pedidos que o cliente faz na página dele. Quem escreve não tem login: por isso
// o limite por link e o pedido nunca vira OS sozinho.

const DAY_MS = 24 * 60 * 60 * 1000;
const REPEAT_MS = 10 * 60 * 1000;
const MAX_PER_DAY = 5;
const MAX_OPEN = 300;
const SHOWN_HANDLED = 50;

export async function sendRequest(
  ctx: MutationCtx,
  input: {
    token: string;
    siteId?: string;
    contactName: string;
    contactPhone: string;
    text: string;
    equipmentKey?: string;
  }
): Promise<void> {
  const scope = await openScope(ctx, input);
  if (!scope) throw notFound("Este link não está mais ativo. Fale com a RLP Engenharia.");
  const { link, customer, site } = scope;
  const contactName = cleanLine(input.contactName, 80, "Nome");
  const contactPhone = cleanLine(input.contactPhone, 30, "Telefone");
  const text = cleanBlock(input.text, 1000, "Pedido");
  if (!contactName) throw ruleViolation("Diga o seu nome");
  const digits = contactPhone.replace(/\D/g, "").length;
  if (digits < 10 || digits > 15) throw ruleViolation("Informe um telefone com DDD");
  if (!text) throw ruleViolation("Conte o que está acontecendo");

  const now = Date.now();
  const recent = await ctx.db
    .query("customerRequests")
    .withIndex("by_linkId_and_createdAt", (q) =>
      q.eq("linkId", link._id).gte("createdAt", now - DAY_MS)
    )
    .take(MAX_PER_DAY);
  // Enviar duas vezes o mesmo texto (toque repetido, internet ruim) é um pedido só.
  if (recent.some((sent) => sent.text === text && now - sent.createdAt < REPEAT_MS)) return;
  if (recent.length >= MAX_PER_DAY) {
    throw ruleViolation(
      "Você já enviou vários pedidos hoje. Se for urgente, fale com a gente pelo WhatsApp."
    );
  }
  const equipment = input.equipmentKey
    ? (await scopeEquipment(ctx, scope)).items.find((item) => item.key === input.equipmentKey)
    : undefined;
  if (input.equipmentKey && !equipment) throw notFound("Equipamento não encontrado");

  await ctx.db.insert("customerRequests", {
    linkId: link._id,
    customerId: customer._id,
    siteId: site?._id,
    contactName,
    contactPhone,
    text,
    equipmentLabel: equipment
      ? [equipment.tag, equipment.description, equipment.environment].filter(Boolean).join(" · ")
      : undefined,
    status: "open",
    createdAt: now,
  });
  await notify(ctx, await activeUsersWithPermission(ctx, "ordens.write"), {
    kind: "N28",
    category: "ordens_servico",
    title: "Pedido de cliente",
    body: `${site?.name ?? customer.name}: ${text}`,
    target: "pedidos_clientes",
  });
}

export const requestRowValidator = v.object({
  _id: v.id("customerRequests"),
  customerId: v.id("customers"),
  customerName: v.string(),
  customerAddress: v.union(v.string(), v.null()),
  site: v.union(siteOptionValidator, v.null()),
  // Para quem era o link usado: diz quem pediu melhor que o nome digitado.
  linkLabel: v.union(v.string(), v.null()),
  contactName: v.string(),
  contactPhone: v.string(),
  text: v.string(),
  equipmentLabel: v.union(v.string(), v.null()),
  status: customerRequestStatus,
  createdAt: v.number(),
  order: v.union(
    v.object({
      _id: v.id("serviceOrders"),
      number: v.number(),
      date: v.number(),
      status: serviceOrderStatus,
    }),
    v.null()
  ),
  reply: v.union(v.string(), v.null()),
  handledByName: v.union(v.string(), v.null()),
  handledAt: v.union(v.number(), v.null()),
});
type RequestRow = Infer<typeof requestRowValidator>;

async function toRow(
  ctx: QueryCtx,
  request: Doc<"customerRequests">,
  names: UserNames
): Promise<RequestRow> {
  const customer = await ctx.db.get("customers", request.customerId);
  const site = request.siteId ? await ctx.db.get("maintenanceSites", request.siteId) : null;
  const link = await ctx.db.get("customerLinks", request.linkId);
  const order = request.serviceOrderId
    ? await ctx.db.get("serviceOrders", request.serviceOrderId)
    : null;
  return {
    _id: request._id,
    customerId: request.customerId,
    customerName: customer?.name ?? "Cliente removido",
    customerAddress: customer?.address ?? null,
    site: site && toSiteOption(site),
    linkLabel: link?.label ?? null,
    contactName: request.contactName,
    contactPhone: request.contactPhone,
    text: request.text,
    equipmentLabel: request.equipmentLabel ?? null,
    status: request.status,
    createdAt: request.createdAt,
    order: order && {
      _id: order._id,
      number: order.number,
      date: order.date,
      status: order.status,
    },
    reply: request.reply ?? null,
    handledByName: request.handledByUserId
      ? await userName(ctx, names, request.handledByUserId)
      : null,
    handledAt: request.handledAt ?? null,
  };
}

/** Os pedidos à espera, do mais antigo ao mais novo, e os últimos já atendidos. */
export async function listRequests(
  ctx: QueryCtx
): Promise<{ open: RequestRow[]; handled: RequestRow[] }> {
  const names: UserNames = new Map();
  const open = await ctx.db
    .query("customerRequests")
    .withIndex("by_status_and_createdAt", (q) => q.eq("status", "open"))
    .take(MAX_OPEN);
  const handled = [];
  for (const status of ["scheduled", "closed"] as const) {
    handled.push(
      ...(await ctx.db
        .query("customerRequests")
        .withIndex("by_status_and_createdAt", (q) => q.eq("status", status))
        .order("desc")
        .take(SHOWN_HANDLED))
    );
  }
  handled.sort((a, b) => b.createdAt - a.createdAt);
  const toRows = async (requests: Doc<"customerRequests">[]) => {
    const rows: RequestRow[] = [];
    for (const request of requests) rows.push(await toRow(ctx, request, names));
    return rows;
  };
  return { open: await toRows(open), handled: await toRows(handled.slice(0, SHOWN_HANDLED)) };
}

async function loadOpenRequest(
  ctx: QueryCtx,
  requestId: Id<"customerRequests">
): Promise<Doc<"customerRequests">> {
  const request = await ctx.db.get("customerRequests", requestId);
  if (!request) throw notFound("Pedido não encontrado");
  if (request.status !== "open") throw ruleViolation("Este pedido já foi atendido");
  return request;
}

/** Abre a OS do pedido. O cliente passa a ver a data da visita na página dele. */
export async function scheduleRequest(
  ctx: MutationCtx,
  user: Doc<"users">,
  requestId: Id<"customerRequests">,
  input: {
    type: ServiceOrderType;
    customerId: Id<"customers">;
    siteId?: Id<"maintenanceSites">;
    address?: string;
    description?: string;
    technicianId?: Id<"users">;
    scheduledFor: number;
    formId?: Id<"serviceOrderForms">;
  }
): Promise<Id<"serviceOrders">> {
  const request = await loadOpenRequest(ctx, requestId);
  if (input.customerId !== request.customerId) {
    throw ruleViolation("A ordem de serviço tem de ser do cliente que fez o pedido");
  }
  const orderId = await createOrder(ctx, user, input);
  await ctx.db.patch("customerRequests", requestId, {
    status: "scheduled",
    serviceOrderId: orderId,
    handledByUserId: user._id,
    handledAt: Date.now(),
  });
  return orderId;
}

/** Encerra sem visita. A resposta aparece para o cliente. */
export async function closeRequest(
  ctx: MutationCtx,
  user: Doc<"users">,
  input: { requestId: Id<"customerRequests">; reply: string }
): Promise<void> {
  const request = await loadOpenRequest(ctx, input.requestId);
  const reply = cleanBlock(input.reply, 500, "Resposta");
  if (!reply) throw ruleViolation("Escreva a resposta que o cliente vai ler");
  await ctx.db.patch("customerRequests", request._id, {
    status: "closed",
    reply,
    handledByUserId: user._id,
    handledAt: Date.now(),
  });
  await logAudit(ctx, user, {
    action: "customer_request.close",
    tableName: "customerRequests",
    recordId: request._id,
    entityLabel: request.contactName,
    details: reply,
  });
}
