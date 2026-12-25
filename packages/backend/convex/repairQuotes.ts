import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { packable, packedArg, packedOr } from "./lib/packedResult";
import { ordensMutation, ordensQuery } from "./lib/rbac";
import {
  decideByLink,
  openPublicQuote,
  publicQuoteValidator,
  recordAnswer,
} from "./model/serviceOrders/repairQuoteApproval";
import {
  createApprovalLink,
  createQuote,
  discardQuote,
  getQuoteDetail,
  listOrderQuotes,
  listQuotes,
  markQuoteSent,
  quoteDetailValidator,
  quoteListValidator,
  quoteRowValidator,
  reopenQuote,
  saveQuote,
  usedItems,
} from "./model/serviceOrders/repairQuotes";
import { repairQuoteItem, reportChannel } from "./schema/serviceOrders";

// Orçamentos de reparo: do problema achado na visita à OS aprovada. O sistema
// não manda nada sozinho: a pessoa envia o link e marca como enviado.

// ---------------------------------------------------------------------------
// Cliente, pelo link e sem entrar no app
// ---------------------------------------------------------------------------

export const open = query({
  args: { token: v.string() },
  returns: v.union(publicQuoteValidator, v.null()),
  handler: async (ctx, args) => await openPublicQuote(ctx, args.token),
});

export const decide = mutation({
  args: {
    token: v.string(),
    revision: v.number(),
    approved: v.boolean(),
    name: v.string(),
    reason: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    await decideByLink(ctx, args);
    return null;
  },
});

// ---------------------------------------------------------------------------
// Escritório
// ---------------------------------------------------------------------------

export const list = ordensQuery({
  args: packedArg,
  returns: packable(quoteListValidator),
  handler: async (ctx, { packed }) => packedOr(packed, await listQuotes(ctx)),
});

export const ofOrder = ordensQuery({
  args: { orderId: v.id("serviceOrders") },
  returns: v.array(quoteRowValidator),
  handler: async (ctx, args) => await listOrderQuotes(ctx, args.orderId),
});

export const get = ordensQuery({
  args: { quoteId: v.id("repairQuotes") },
  returns: v.union(quoteDetailValidator, v.null()),
  handler: async (ctx, args) => await getQuoteDetail(ctx, args.quoteId),
});

/** Itens de orçamentos anteriores, com o último preço cobrado. */
export const items = ordensQuery({
  args: {},
  returns: v.array(
    v.object({ description: v.string(), unit: v.string(), unitCents: v.number() })
  ),
  handler: async (ctx) => await usedItems(ctx),
});

export const create = ordensMutation({
  args: { orderId: v.id("serviceOrders") },
  returns: v.id("repairQuotes"),
  handler: async (ctx, args) => await createQuote(ctx, ctx.user, args.orderId),
});

export const save = ordensMutation({
  args: {
    quoteId: v.id("repairQuotes"),
    problem: v.string(),
    items: v.array(repairQuoteItem),
    photoIds: v.array(v.id("_storage")),
    terms: v.optional(v.string()),
    validDays: v.number(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    await saveQuote(ctx, ctx.user, args);
    return null;
  },
});

export const createLink = ordensMutation({
  args: { quoteId: v.id("repairQuotes") },
  returns: v.string(),
  handler: async (ctx, args) => await createApprovalLink(ctx, ctx.user, args.quoteId),
});

export const markSent = ordensMutation({
  args: { quoteId: v.id("repairQuotes"), channel: reportChannel, to: v.optional(v.string()) },
  returns: v.null(),
  handler: async (ctx, args) => {
    await markQuoteSent(ctx, ctx.user, args);
    return null;
  },
});

export const reopen = ordensMutation({
  args: { quoteId: v.id("repairQuotes") },
  returns: v.null(),
  handler: async (ctx, args) => {
    await reopenQuote(ctx, ctx.user, args.quoteId);
    return null;
  },
});

export const discard = ordensMutation({
  args: { quoteId: v.id("repairQuotes") },
  returns: v.null(),
  handler: async (ctx, args) => {
    await discardQuote(ctx, ctx.user, args.quoteId);
    return null;
  },
});

/** Resposta que o cliente deu por telefone ou mensagem. */
export const answer = ordensMutation({
  args: {
    quoteId: v.id("repairQuotes"),
    approved: v.boolean(),
    name: v.string(),
    reason: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    await recordAnswer(ctx, ctx.user, args);
    return null;
  },
});
