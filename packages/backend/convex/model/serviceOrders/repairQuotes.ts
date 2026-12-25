import { v, type Infer, type ObjectType } from "convex/values";
import {
  repairQuoteName,
  repairQuotePriceCents,
  repairQuoteStatus,
  type RepairQuoteStatus,
} from "@rlpapp/shared/manutencao/repairQuotes";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { logAudit } from "../../lib/audit";
import { notFound, ruleViolation } from "../../lib/domainErrors";
import {
  repairQuoteCosts,
  repairQuoteItem,
  reportChannel,
  serviceOrderStatus,
  type repairQuoteContent,
} from "../../schema/serviceOrders";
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
import {
  cleanContent,
  cleanCosts,
  cleanItems,
  shownContent,
  shownContentValidator,
} from "./repairQuoteContent";

// Orçamento de reparo pelo lado do escritório. O problema relatado na visita já
// chega como rascunho; o escritório põe preço e manda o link. A resposta do
// cliente fica em `repairQuoteApproval.ts`.

const LIST_LIMIT = 500;
export const MAX_QUOTES_PER_ORDER = 20;
export const MAX_PHOTOS = 30;
const MAX_VALID_DAYS = 180;
const DAY_MS = 24 * 60 * 60 * 1000;

export type RepairQuote = Doc<"repairQuotes">;

export const quoteRowValidator = v.object({
  _id: v.id("repairQuotes"),
  number: v.number(),
  reference: v.union(v.string(), v.null()),
  /** A visita de origem; `null` quando o cliente pediu sem visita. */
  orderId: v.union(v.id("serviceOrders"), v.null()),
  customerName: v.string(),
  address: v.union(v.string(), v.null()),
  problem: v.string(),
  service: v.union(v.string(), v.null()),
  stopped: v.boolean(),
  totalCents: v.number(),
  createdAt: v.number(),
  submittedAt: v.union(v.number(), v.null()),
  clearedAt: v.union(v.number(), v.null()),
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
    reference: quote.reference ?? null,
    orderId: quote.orderId ?? null,
    customerName: quote.customerName,
    address: quote.address ?? null,
    problem: quote.problem,
    service: quote.service ?? null,
    stopped: quote.stopped,
    totalCents: repairQuotePriceCents(quote),
    createdAt: quote.createdAt,
    submittedAt: quote.submitted?.at ?? null,
    clearedAt: quote.cleared?.at ?? null,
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
  ...shownContentValidator.fields,
  visit: v.union(
    v.object({
      number: v.number(),
      at: v.number(),
      technicianName: v.union(v.string(), v.null()),
    }),
    v.null()
  ),
  hasCustomer: v.boolean(),
  items: v.array(repairQuoteItem),
  costs: v.union(repairQuoteCosts, v.null()),
  validDays: v.number(),
  /** Fotos da visita; `photoIds` são as que o cliente vê. */
  photos: v.array(photoValidator),
  photoIds: v.array(v.id("_storage")),
  hasLink: v.boolean(),
  /** Versão que está na tela: aprovar outra é recusado. */
  revision: v.number(),
  submitted: v.union(v.object({ at: v.number(), byName: v.string() }), v.null()),
  cleared: v.union(v.object({ at: v.number(), byName: v.string() }), v.null()),
  returned: v.union(
    v.object({ at: v.number(), byName: v.string(), note: v.string() }),
    v.null()
  ),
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

export function quoteLabel(quote: Pick<RepairQuote, "number" | "reference" | "customerName">): string {
  return `${repairQuoteName(quote)} · ${quote.customerName}`;
}

export function statusOf(quote: RepairQuote, now: number): RepairQuoteStatus {
  return repairQuoteStatus(toQuoteRow(quote), now);
}

/** Ainda não saiu: dá para alterar, mesmo já aprovado por dentro. */
export function isUnsent(quote: RepairQuote): boolean {
  return ["draft", "review", "ready"].includes(statusOf(quote, Date.now()));
}

export async function loadQuote(
  ctx: QueryCtx,
  quoteId: Id<"repairQuotes">
): Promise<RepairQuote> {
  const quote = await ctx.db.get("repairQuotes", quoteId);
  if (!quote) throw notFound("Orçamento de reparo não encontrado");
  return quote;
}

/** A visita que achou o problema, se houve uma. */
export async function visitOf(
  ctx: QueryCtx,
  quote: RepairQuote
): Promise<Doc<"serviceOrders"> | null> {
  return quote.orderId ? await loadOrder(ctx, quote.orderId) : null;
}

export async function quotesOfOrder(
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
  const visit = await visitOf(ctx, quote);
  const repairOrder = quote.repairOrderId
    ? await ctx.db.get("serviceOrders", quote.repairOrderId)
    : null;
  const names: UserNames = new Map();
  const { sent, decision, returned } = quote;
  const signed = async (step: RepairQuote["cleared"]) =>
    step ? { at: step.at, byName: await userName(ctx, names, step.byUserId) } : null;
  return {
    ...toQuoteRow(quote),
    ...shownContent(quote),
    visit: visit && {
      number: visit.number,
      at: visit.date,
      technicianName: visit.technicianId ? await userName(ctx, names, visit.technicianId) : null,
    },
    hasCustomer: quote.customerId !== undefined,
    items: quote.items,
    costs: quote.costs ?? null,
    validDays: quote.validDays,
    photos: visit ? await photoLinks(ctx, await visitPhotoIds(ctx, visit)) : [],
    photoIds: quote.photoIds,
    hasLink: quote.token !== undefined,
    revision: quote.updatedAt,
    submitted: await signed(quote.submitted),
    cleared: await signed(quote.cleared),
    returned: returned
      ? {
          at: returned.at,
          byName: await userName(ctx, names, returned.byUserId),
          note: returned.note,
        }
      : null,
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

type AuditAction =
  | "create"
  | "update"
  | "submit"
  | "clear"
  | "return"
  | "link"
  | "sent"
  | "reopen"
  | "discard"
  | "decide";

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
  actorId?: Id<"users">,
  /** Ausente: todos que gerenciam as OS. */
  recipients?: Id<"users">[]
): Promise<void> {
  await notify(
    ctx,
    recipients ?? (await activeUsersWithPermission(ctx, "ordens.write")),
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

export function requireUnsent(quote: RepairQuote): void {
  if (!isUnsent(quote)) {
    throw ruleViolation("Este orçamento já saiu. Reabra para alterar.");
  }
}

export type QuoteInput = {
  quoteId: Id<"repairQuotes">;
  problem: string;
  items: Infer<typeof repairQuoteItem>[];
  photoIds: Id<"_storage">[];
  validDays: number;
  costs?: Infer<typeof repairQuoteCosts>;
} & ObjectType<typeof repairQuoteContent>;

export async function saveQuote(
  ctx: MutationCtx,
  user: Doc<"users">,
  input: QuoteInput
): Promise<number> {
  const quote = await loadQuote(ctx, input.quoteId);
  requireUnsent(quote);
  if (!(Number.isInteger(input.validDays) && input.validDays >= 1 && input.validDays <= MAX_VALID_DAYS)) {
    throw ruleViolation(`A validade vai de 1 a ${MAX_VALID_DAYS} dias`);
  }
  // Só fotos desta visita: um id de outro lugar não vai parar no link do cliente.
  const visit = await visitOf(ctx, quote);
  const allowed = new Set(visit ? await visitPhotoIds(ctx, visit) : []);
  const photoIds = [...new Set(input.photoIds)].filter((id) => allowed.has(id));
  if (photoIds.length > MAX_PHOTOS) throw ruleViolation(`Use até ${MAX_PHOTOS} fotos`);
  const updatedAt = Math.max(Date.now(), quote.updatedAt + 1);
  await ctx.db.patch("repairQuotes", quote._id, {
    problem: cleanBlock(input.problem, 20_000, "Problema"),
    items: cleanItems(input.items),
    photoIds,
    ...cleanContent(input),
    costs: cleanCosts(input.costs),
    validDays: input.validDays,
    // O link que já existe passa a valer pelos dias novos.
    validUntil: quote.token ? validUntil(input.validDays, Date.now()) : undefined,
    // A aprovação era do que estava escrito antes.
    submitted: undefined,
    cleared: undefined,
    ownerId: user._id,
    updatedAt,
  });
  await auditQuote(ctx, user, quote, "update");
  return updatedAt;
}

/** O orçamento está pronto para o cliente responder? */
export function requireReady(quote: RepairQuote): void {
  if (!quote.customerId) throw ruleViolation("Vincule o cliente ao cadastro na OS da visita");
  if (quote.pricing === "closed") {
    if (!quote.service) throw ruleViolation("Escreva o que será feito");
  } else {
    if (!quote.problem && !quote.service) throw ruleViolation("Escreva o problema encontrado");
    if (quote.items.some((item) => item.unitCents === null)) {
      throw ruleViolation("Ponha o preço em todos os itens");
    }
  }
  if (repairQuotePriceCents(quote) <= 0) throw ruleViolation("O preço precisa ser maior que zero");
}

/** Nada vai ao cliente, nem é dado por aceito, sem a diretoria ou a engenharia aprovar. */
export function requireCleared(quote: RepairQuote): void {
  if (!quote.cleared) {
    throw ruleViolation("Falta a aprovação da diretoria ou da engenharia");
  }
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
  requireUnsent(quote);
  requireReady(quote);
  requireCleared(quote);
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
  requireCleared(quote);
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
    submitted: undefined,
    cleared: undefined,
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
  const visit = quote?.orderId ? await ctx.db.get("serviceOrders", quote.orderId) : null;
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
  for (const quote of quotes) {
    const { token, sent, decision, discardedAt } = quote;
    if (!token || !quote.cleared || discardedAt !== undefined || !(sent || decision)) continue;
    rows.push({
      number: quote.number,
      siteId: (await visitOf(ctx, quote))?.siteId ?? quote.siteId ?? null,
      problem: quote.problem || (quote.service ?? ""),
      totalCents: repairQuotePriceCents(quote),
      sentAt: sent?.at ?? null,
      validUntil: quote.validUntil ?? null,
      approved: decision?.approved ?? null,
      discardedAt: null,
      token,
    });
  }
  return rows;
}
