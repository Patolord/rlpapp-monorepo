import { v, type Infer } from "convex/values";
import {
  DEFAULT_VALID_DAYS,
  formatRepairQuoteNumber,
  quoteTotalCents,
  repairQuoteStatus,
  type RepairQuoteStatus,
} from "@rlpapp/shared/manutencao/repairQuotes";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { logAudit } from "../../lib/audit";
import { notFound, ruleViolation } from "../../lib/domainErrors";
import { repairQuoteItem, reportChannel, serviceOrderStatus } from "../../schema/serviceOrders";
import { activeUsersWithPermission, notify } from "../notifications/notify";
import { cleanBlock, cleanLine } from "./input";
import { listPendingOrders, resolvePending } from "./office";
import {
  loadOrder,
  orderRowValidator,
  photoLinks,
  photoValidator,
  userName,
  type OrderRow,
  type UserNames,
} from "./orders";
import { newPublicToken } from "./publicToken";
import { customerRecipients, recipientsValidator } from "./recipients";
import { startOfDay } from "./recurringVisits";

// Orçamento de reparo pelo lado do escritório. O problema relatado na visita já
// chega como rascunho; o escritório põe preço e manda o link. A resposta do
// cliente fica em `repairQuoteApproval.ts`.

const LIST_LIMIT = 500;
const MAX_QUOTES_PER_ORDER = 20;
const MAX_ITEMS = 60;
const MAX_PHOTOS = 30;
const MAX_VALID_DAYS = 180;
/** Teto por item (R$ 10 milhões): acima disso é erro de digitação. */
const MAX_ITEM_CENTS = 1_000_000_000;
const DAY_MS = 24 * 60 * 60 * 1000;

export type RepairQuote = Doc<"repairQuotes">;

export const quoteRowValidator = v.object({
  _id: v.id("repairQuotes"),
  number: v.number(),
  orderId: v.id("serviceOrders"),
  customerName: v.string(),
  address: v.union(v.string(), v.null()),
  problem: v.string(),
  stopped: v.boolean(),
  totalCents: v.number(),
  createdAt: v.number(),
  sentAt: v.union(v.number(), v.null()),
  validUntil: v.union(v.number(), v.null()),
  approved: v.union(v.boolean(), v.null()),
  decidedAt: v.union(v.number(), v.null()),
  discardedAt: v.union(v.number(), v.null()),
  repairOrderId: v.union(v.id("serviceOrders"), v.null()),
});
type QuoteRow = Infer<typeof quoteRowValidator>;

export function toQuoteRow(quote: RepairQuote): QuoteRow {
  return {
    _id: quote._id,
    number: quote.number,
    orderId: quote.orderId,
    customerName: quote.customerName,
    address: quote.address ?? null,
    problem: quote.problem,
    stopped: quote.stopped,
    totalCents: quoteTotalCents(quote.items),
    createdAt: quote.createdAt,
    sentAt: quote.sent?.at ?? null,
    validUntil: quote.validUntil ?? null,
    approved: quote.decision?.approved ?? null,
    decidedAt: quote.decision?.at ?? null,
    discardedAt: quote.discardedAt ?? null,
    repairOrderId: quote.repairOrderId ?? null,
  };
}

export const quoteDetailValidator = v.object({
  ...quoteRowValidator.fields,
  orderNumber: v.number(),
  visitAt: v.number(),
  technicianName: v.union(v.string(), v.null()),
  hasCustomer: v.boolean(),
  items: v.array(repairQuoteItem),
  terms: v.union(v.string(), v.null()),
  validDays: v.number(),
  /** Fotos da visita; `photoIds` são as que o cliente vê. */
  photos: v.array(photoValidator),
  photoIds: v.array(v.id("_storage")),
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
  decision: v.union(
    v.object({
      at: v.number(),
      approved: v.boolean(),
      name: v.string(),
      reason: v.union(v.string(), v.null()),
      /** Quem do escritório registrou; `null` quando o cliente respondeu pelo link. */
      recordedByName: v.union(v.string(), v.null()),
    }),
    v.null()
  ),
  repairOrder: v.union(
    v.object({ _id: v.id("serviceOrders"), number: v.number(), status: serviceOrderStatus }),
    v.null()
  ),
  recipients: recipientsValidator,
});

export function quoteLabel(quote: Pick<RepairQuote, "number" | "customerName">): string {
  return `${formatRepairQuoteNumber(quote.number)} · ${quote.customerName}`;
}

export function statusOf(quote: RepairQuote, now: number): RepairQuoteStatus {
  return repairQuoteStatus(toQuoteRow(quote), now);
}

export async function loadQuote(
  ctx: QueryCtx,
  quoteId: Id<"repairQuotes">
): Promise<RepairQuote> {
  const quote = await ctx.db.get("repairQuotes", quoteId);
  if (!quote) throw notFound("Orçamento de reparo não encontrado");
  return quote;
}

async function quotesOfOrder(
  ctx: QueryCtx,
  orderId: Id<"serviceOrders">
): Promise<RepairQuote[]> {
  return await ctx.db
    .query("repairQuotes")
    .withIndex("by_orderId", (q) => q.eq("orderId", orderId))
    .take(MAX_QUOTES_PER_ORDER);
}

/** Os orçamentos mais recentes e as pendências de visita que ainda não viraram um. */
export async function listQuotes(
  ctx: QueryCtx
): Promise<{ quotes: QuoteRow[]; unquoted: OrderRow[] }> {
  const quotes = await ctx.db
    .query("repairQuotes")
    .withIndex("by_number")
    .order("desc")
    .take(LIST_LIMIT);
  const unquoted: OrderRow[] = [];
  for (const order of await listPendingOrders(ctx)) {
    if ((await quotesOfOrder(ctx, order._id)).length === 0) unquoted.push(order);
  }
  return { quotes: quotes.map(toQuoteRow), unquoted };
}

export const quoteListValidator = v.object({
  quotes: v.array(quoteRowValidator),
  unquoted: v.array(orderRowValidator),
});

/** Os orçamentos que saíram da visita e, na OS do reparo, o que o cliente aprovou. */
export async function listOrderQuotes(
  ctx: QueryCtx,
  orderId: Id<"serviceOrders">
): Promise<QuoteRow[]> {
  const quotes = await quotesOfOrder(ctx, orderId);
  const order = await loadOrder(ctx, orderId);
  const origin = order.repairQuoteId
    ? await ctx.db.get("repairQuotes", order.repairQuoteId)
    : null;
  return (origin ? [origin, ...quotes] : quotes).map(toQuoteRow);
}

/** Fotos da visita que podem ir ao cliente: as dos problemas e, depois, as demais. */
async function visitPhotoIds(
  ctx: QueryCtx,
  order: Doc<"serviceOrders">
): Promise<Id<"_storage">[]> {
  const checks = await ctx.db
    .query("serviceOrderEquipmentChecks")
    .withIndex("by_orderId", (q) => q.eq("orderId", order._id))
    .take(200);
  return [
    ...new Set([
      ...(order.problems ?? []).flatMap((problem) => problem.photoIds),
      ...(order.answers ?? []).flatMap((answer) => answer.photoIds ?? []),
      ...checks.flatMap((check) => check.photoIds),
    ]),
  ];
}

export async function getQuoteDetail(
  ctx: QueryCtx,
  quoteId: Id<"repairQuotes">
): Promise<Infer<typeof quoteDetailValidator> | null> {
  const quote = await ctx.db.get("repairQuotes", quoteId);
  if (!quote) return null;
  const order = await loadOrder(ctx, quote.orderId);
  const repairOrder = quote.repairOrderId
    ? await ctx.db.get("serviceOrders", quote.repairOrderId)
    : null;
  const names: UserNames = new Map();
  const { sent, decision } = quote;
  return {
    ...toQuoteRow(quote),
    orderNumber: order.number,
    visitAt: order.date,
    technicianName: order.technicianId ? await userName(ctx, names, order.technicianId) : null,
    hasCustomer: quote.customerId !== undefined,
    items: quote.items,
    terms: quote.terms ?? null,
    validDays: quote.validDays,
    photos: await photoLinks(ctx, await visitPhotoIds(ctx, order)),
    photoIds: quote.photoIds,
    hasLink: quote.token !== undefined,
    sent: sent
      ? {
          at: sent.at,
          byName: await userName(ctx, names, sent.byUserId),
          channel: sent.channel,
          to: sent.to ?? null,
        }
      : null,
    decision: decision
      ? {
          at: decision.at,
          approved: decision.approved,
          name: decision.name,
          reason: decision.reason ?? null,
          recordedByName: decision.byUserId
            ? await userName(ctx, names, decision.byUserId)
            : null,
        }
      : null,
    repairOrder: repairOrder && {
      _id: repairOrder._id,
      number: repairOrder.number,
      status: repairOrder.status,
    },
    recipients: await customerRecipients(ctx, quote.customerId),
  };
}

/** Itens já cobrados antes, com o último preço, para não digitar de novo. */
export async function usedItems(
  ctx: QueryCtx
): Promise<{ description: string; unit: string; unitCents: number }[]> {
  const quotes = await ctx.db
    .query("repairQuotes")
    .withIndex("by_number")
    .order("desc")
    .take(LIST_LIMIT);
  const latest = new Map<string, { description: string; unit: string; unitCents: number }>();
  for (const { description, unit, unitCents } of quotes.flatMap((quote) => quote.items)) {
    const key = description.toLowerCase();
    if (unitCents !== null && !latest.has(key)) latest.set(key, { description, unit, unitCents });
  }
  return [...latest.values()].sort((a, b) => a.description.localeCompare(b.description, "pt-BR"));
}

type AuditAction = "create" | "update" | "link" | "sent" | "reopen" | "discard" | "decide";

export async function auditQuote(
  ctx: MutationCtx,
  user: Doc<"users">,
  quote: RepairQuote,
  action: AuditAction,
  extra: { details?: string; source?: string } = {}
): Promise<void> {
  await logAudit(ctx, user, {
    action: `repair_quote.${action}`,
    tableName: "repairQuotes",
    recordId: quote._id,
    entityLabel: quoteLabel(quote),
    ...extra,
  });
}

/** Avisa quem gerencia as OS: o orçamento é de quem estiver no escritório, não de uma pessoa só. */
export async function notifyQuote(
  ctx: MutationCtx,
  quote: RepairQuote,
  notice: { title: string; body: string },
  actorId?: Id<"users">
): Promise<void> {
  await notify(
    ctx,
    await activeUsersWithPermission(ctx, "ordens.write"),
    {
      ...notice,
      kind: "N30",
      category: "ordens_servico",
      target: "orcamento_reparo",
      params: { quoteId: quote._id },
    },
    { actorId }
  );
}

const firstLine = (text: string) => text.split("\n")[0].slice(0, 180).trim();

/** Rascunho com o que a visita já diz: um item por problema, esperando o preço. */
async function insertDraft(
  ctx: MutationCtx,
  user: Doc<"users">,
  order: Doc<"serviceOrders">,
  ownerId?: Id<"users">
): Promise<RepairQuote> {
  const problems = order.problems ?? [];
  const texts =
    problems.length > 0
      ? problems.map(({ equipment, description }) =>
          equipment ? `${equipment}: ${description}` : description
        )
      : [order.pendingNote ?? order.report ?? ""].filter(Boolean);
  const last = await ctx.db.query("repairQuotes").withIndex("by_number").order("desc").first();
  const now = Date.now();
  const quoteId = await ctx.db.insert("repairQuotes", {
    number: (last?.number ?? 0) + 1,
    orderId: order._id,
    customerId: order.customerId,
    customerName: order.customerName,
    address: order.address,
    problem: texts.join("\n\n"),
    photoIds: problems.flatMap((problem) => problem.photoIds).slice(0, MAX_PHOTOS),
    stopped: problems.some((problem) => problem.stopped),
    items: texts.map((text) => ({
      description: `Reparo: ${firstLine(text)}`,
      quantity: 1,
      unit: "un",
      unitCents: null,
    })),
    validDays: DEFAULT_VALID_DAYS,
    ownerId,
    createdByUserId: user._id,
    createdAt: now,
    updatedAt: now,
  });
  const quote = await loadQuote(ctx, quoteId);
  await auditQuote(ctx, user, quote, "create", ownerId ? {} : { source: "campo" });
  return quote;
}

/** Check-out com problema relatado: o rascunho nasce sozinho e o escritório é avisado. */
export async function draftQuoteFromVisit(
  ctx: MutationCtx,
  user: Doc<"users">,
  orderId: Id<"serviceOrders">
): Promise<void> {
  const quote = await insertDraft(ctx, user, await loadOrder(ctx, orderId));
  await notifyQuote(
    ctx,
    quote,
    {
      title: quote.stopped ? "Equipamento parado: faça o orçamento" : "Problema encontrado: faça o orçamento",
      body: `${quote.customerName}. ${quote.problem}`,
    },
    user._id
  );
}

/** Orçamento de uma visita concluída, aberto pelo escritório. O que já está em preparo é devolvido. */
export async function createQuote(
  ctx: MutationCtx,
  user: Doc<"users">,
  orderId: Id<"serviceOrders">
): Promise<Id<"repairQuotes">> {
  const order = await loadOrder(ctx, orderId);
  if (order.status !== "completed") {
    throw ruleViolation("O orçamento de reparo sai de uma visita concluída");
  }
  const existing = await quotesOfOrder(ctx, orderId);
  const draft = existing.find((quote) => statusOf(quote, Date.now()) === "draft");
  if (draft) return draft._id;
  if (existing.length >= MAX_QUOTES_PER_ORDER) {
    throw ruleViolation("Esta visita já tem orçamentos demais");
  }
  return (await insertDraft(ctx, user, order, user._id))._id;
}

function requireDraft(quote: RepairQuote): void {
  if (statusOf(quote, Date.now()) !== "draft") {
    throw ruleViolation("Este orçamento já saiu. Reabra para alterar.");
  }
}

function cleanItems(items: Infer<typeof repairQuoteItem>[]): Infer<typeof repairQuoteItem>[] {
  if (items.length > MAX_ITEMS) throw ruleViolation(`Use até ${MAX_ITEMS} itens`);
  return items.map((item) => {
    const description = cleanLine(item.description, 200, "Item");
    if (!description) throw ruleViolation("Descreva todos os itens");
    if (!(item.quantity > 0 && item.quantity <= 100_000)) {
      throw ruleViolation(`Quantidade inválida em "${description}"`);
    }
    const { unitCents } = item;
    if (unitCents !== null && !(Number.isInteger(unitCents) && unitCents >= 0 && unitCents <= MAX_ITEM_CENTS)) {
      throw ruleViolation(`Preço inválido em "${description}"`);
    }
    return {
      description,
      quantity: item.quantity,
      unit: cleanLine(item.unit, 12, "Unidade") || "un",
      unitCents,
    };
  });
}

export type QuoteInput = {
  quoteId: Id<"repairQuotes">;
  problem: string;
  items: Infer<typeof repairQuoteItem>[];
  photoIds: Id<"_storage">[];
  terms?: string;
  validDays: number;
};

export async function saveQuote(
  ctx: MutationCtx,
  user: Doc<"users">,
  input: QuoteInput
): Promise<void> {
  const quote = await loadQuote(ctx, input.quoteId);
  requireDraft(quote);
  if (!(Number.isInteger(input.validDays) && input.validDays >= 1 && input.validDays <= MAX_VALID_DAYS)) {
    throw ruleViolation(`A validade vai de 1 a ${MAX_VALID_DAYS} dias`);
  }
  // Só fotos desta visita: um id de outro lugar não vai parar no link do cliente.
  const allowed = new Set(await visitPhotoIds(ctx, await loadOrder(ctx, quote.orderId)));
  const photoIds = [...new Set(input.photoIds)].filter((id) => allowed.has(id));
  if (photoIds.length > MAX_PHOTOS) throw ruleViolation(`Use até ${MAX_PHOTOS} fotos`);
  await ctx.db.patch("repairQuotes", quote._id, {
    problem: cleanBlock(input.problem, 20_000, "Problema"),
    items: cleanItems(input.items),
    photoIds,
    terms: cleanBlock(input.terms, 4000, "Condições") || undefined,
    validDays: input.validDays,
    // O link que já existe passa a valer pelos dias novos.
    validUntil: quote.token ? validUntil(input.validDays, Date.now()) : undefined,
    ownerId: user._id,
    updatedAt: Math.max(Date.now(), quote.updatedAt + 1),
  });
  await auditQuote(ctx, user, quote, "update");
}

/** O orçamento está pronto para o cliente responder? */
export function requireReady(quote: RepairQuote): void {
  if (!quote.customerId) throw ruleViolation("Vincule o cliente ao cadastro na OS da visita");
  if (!quote.problem) throw ruleViolation("Escreva o problema encontrado");
  if (quote.items.some((item) => item.unitCents === null)) {
    throw ruleViolation("Ponha o preço em todos os itens");
  }
  if (quoteTotalCents(quote.items) <= 0) throw ruleViolation("O total precisa ser maior que zero");
}

/** Fim do último dia de validade, contando a partir de hoje. */
function validUntil(validDays: number, now: number): number {
  return startOfDay(now) + (validDays + 1) * DAY_MS - 1;
}

/** O token do link de aprovação; pedir de novo devolve o mesmo. */
export async function createApprovalLink(
  ctx: MutationCtx,
  user: Doc<"users">,
  quoteId: Id<"repairQuotes">
): Promise<string> {
  const quote = await loadQuote(ctx, quoteId);
  const now = Date.now();
  const status = statusOf(quote, now);
  if (quote.token && status === "sent") return quote.token;
  requireDraft(quote);
  requireReady(quote);
  const token = quote.token ?? newPublicToken();
  await ctx.db.patch("repairQuotes", quoteId, {
    token,
    ownerId: user._id,
    validUntil: validUntil(quote.validDays, now),
  });
  if (!quote.token) await auditQuote(ctx, user, quote, "link");
  return token;
}

export async function markQuoteSent(
  ctx: MutationCtx,
  user: Doc<"users">,
  input: { quoteId: Id<"repairQuotes">; channel: Infer<typeof reportChannel>; to?: string }
): Promise<void> {
  const quote = await loadQuote(ctx, input.quoteId);
  // O cliente pode ter respondido antes de a pessoa voltar para marcar o envio.
  if (!quote.token || quote.discardedAt !== undefined) {
    throw ruleViolation("Crie o link antes de marcar como enviado");
  }
  const to = cleanLine(input.to, 120, "Destinatário") || undefined;
  await ctx.db.patch("repairQuotes", quote._id, {
    sent: { at: Date.now(), byUserId: user._id, channel: input.channel, to },
  });
  await auditQuote(ctx, user, quote, "sent", { details: to });
}

/** Volta a rascunho para mudar preço ou prazo. O link que saiu para de abrir. */
export async function reopenQuote(
  ctx: MutationCtx,
  user: Doc<"users">,
  quoteId: Id<"repairQuotes">
): Promise<void> {
  const quote = await loadQuote(ctx, quoteId);
  if (quote.decision?.approved) {
    throw ruleViolation("O cliente já aprovou. Faça outro orçamento para mudar o combinado.");
  }
  await ctx.db.patch("repairQuotes", quoteId, {
    token: undefined,
    validUntil: undefined,
    sent: undefined,
    decision: undefined,
    discardedAt: undefined,
    ownerId: user._id,
    updatedAt: Math.max(Date.now(), quote.updatedAt + 1),
  });
  const { decision } = quote;
  await auditQuote(ctx, user, quote, "reopen", {
    details: decision ? `Antes, recusado por ${decision.name}` : undefined,
  });
}

/** O problema não vira venda (garantia, contrato, já resolvido). */
export async function discardQuote(
  ctx: MutationCtx,
  user: Doc<"users">,
  quoteId: Id<"repairQuotes">
): Promise<void> {
  const quote = await loadQuote(ctx, quoteId);
  if (quote.discardedAt !== undefined) return;
  if (quote.decision?.approved) throw ruleViolation("O cliente já aprovou este orçamento");
  await ctx.db.patch("repairQuotes", quoteId, { discardedAt: Date.now(), token: undefined });
  await auditQuote(ctx, user, quote, "discard");
}

/** O reparo aprovado foi feito: a pendência da visita que o achou se resolve. */
export async function finishRepair(
  ctx: MutationCtx,
  user: Doc<"users">,
  quoteId: Id<"repairQuotes">
): Promise<void> {
  const quote = await ctx.db.get("repairQuotes", quoteId);
  const visit = quote ? await ctx.db.get("serviceOrders", quote.orderId) : null;
  if (visit) await resolvePending(ctx, user, visit._id);
}

/** O que o portal do cliente lista: os orçamentos que chegaram ao cliente, do mais novo ao mais antigo. */
export async function sentQuotesOfCustomer(ctx: QueryCtx, customerId: Id<"customers">) {
  const quotes = await ctx.db
    .query("repairQuotes")
    .withIndex("by_customerId", (q) => q.eq("customerId", customerId))
    .order("desc")
    .take(LIST_LIMIT);
  const rows = [];
  for (const { token, sent, decision, discardedAt, ...quote } of quotes) {
    if (!token || discardedAt !== undefined || !(sent || decision)) continue;
    rows.push({
      number: quote.number,
      siteId: (await loadOrder(ctx, quote.orderId)).siteId ?? null,
      problem: quote.problem,
      totalCents: quoteTotalCents(quote.items),
      sentAt: sent?.at ?? null,
      validUntil: quote.validUntil ?? null,
      approved: decision?.approved ?? null,
      discardedAt: null,
      token,
    });
  }
  return rows;
}
