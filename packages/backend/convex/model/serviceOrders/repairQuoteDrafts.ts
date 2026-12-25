import { DEFAULT_VALID_DAYS, REPAIR_TERMS } from "@rlpapp/shared/manutencao/repairQuotes";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { ruleViolation } from "../../lib/domainErrors";
import { cleanBlock, cleanLine } from "./input";
import { requireCustomer } from "./office";
import { loadOrder } from "./orders";
import {
  auditQuote,
  isUnsent,
  loadQuote,
  MAX_PHOTOS,
  MAX_QUOTES_PER_ORDER,
  notifyQuote,
  quotesOfOrder,
  type RepairQuote,
} from "./repairQuotes";
import { resolveSite } from "./sites";

// Como um orçamento de reparo nasce: sozinho, do problema relatado na visita,
// ou aberto pelo escritório, de uma visita ou de um pedido do cliente.

const firstLine = (text: string) => text.split("\n")[0].slice(0, 180).trim();

/** Um orçamento novo: preço fechado e as condições usuais, à espera do valor. */
async function insertQuote(
  ctx: MutationCtx,
  user: Doc<"users">,
  fields: Pick<RepairQuote, "customerName" | "problem"> &
    Partial<
      Pick<
        RepairQuote,
        | "orderId"
        | "customerId"
        | "siteId"
        | "address"
        | "photoIds"
        | "stopped"
        | "service"
        | "equipment"
        | "ownerId"
      >
    >
): Promise<RepairQuote> {
  const last = await ctx.db.query("repairQuotes").withIndex("by_number").order("desc").first();
  const now = Date.now();
  const quoteId = await ctx.db.insert("repairQuotes", {
    number: (last?.number ?? 0) + 1,
    photoIds: [],
    stopped: false,
    items: [],
    pricing: "closed",
    ...REPAIR_TERMS,
    validDays: DEFAULT_VALID_DAYS,
    createdByUserId: user._id,
    createdAt: now,
    updatedAt: now,
    ...fields,
  });
  const quote = await loadQuote(ctx, quoteId);
  await auditQuote(ctx, user, quote, "create", fields.ownerId ? {} : { source: "campo" });
  return quote;
}

/** Rascunho com o que a visita já diz, esperando o preço. */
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
  const equipment = [...new Set(problems.flatMap((problem) => problem.equipment ?? []))];
  return await insertQuote(ctx, user, {
    orderId: order._id,
    customerId: order.customerId,
    customerName: order.customerName,
    address: order.address,
    problem: texts.join("\n\n"),
    photoIds: problems.flatMap((problem) => problem.photoIds).slice(0, MAX_PHOTOS),
    stopped: problems.some((problem) => problem.stopped),
    service: texts.map((text) => `Reparo: ${firstLine(text)}`).join("\n") || undefined,
    equipment: equipment.join(", ").slice(0, 200) || undefined,
    ownerId,
  });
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
  const draft = existing.find(isUnsent);
  if (draft) return draft._id;
  if (existing.length >= MAX_QUOTES_PER_ORDER) {
    throw ruleViolation("Esta visita já tem orçamentos demais");
  }
  return (await insertDraft(ctx, user, order, user._id))._id;
}

/** Orçamento de um pedido que chegou sem visita: por e-mail, WhatsApp ou telefone. */
export async function createQuoteForCustomer(
  ctx: MutationCtx,
  user: Doc<"users">,
  input: {
    customerId: Id<"customers">;
    siteId?: Id<"maintenanceSites">;
    address?: string;
    problem?: string;
  }
): Promise<Id<"repairQuotes">> {
  const customer = await requireCustomer(ctx, input.customerId);
  const address = cleanLine(input.address, 200, "Endereço");
  const site = await resolveSite(ctx, user, customer, { siteId: input.siteId, address });
  const quote = await insertQuote(ctx, user, {
    customerId: customer._id,
    customerName: customer.name,
    siteId: site?._id,
    address: address || site?.address || customer.address,
    problem: cleanBlock(input.problem, 20_000, "Pedido"),
    ownerId: user._id,
  });
  return quote._id;
}
