import { v, type Infer } from "convex/values";
import { isQuoteExpired } from "@rlpapp/shared/manutencao/repairQuotes";
import { isBusinessDay } from "@rlpapp/shared/manutencao/routines";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { getAgentTokenClaims } from "../../lib/agentTokens";
import { notFound, ruleViolation } from "../../lib/domainErrors";
import { repairQuoteItem } from "../../schema/serviceOrders";
import { cleanBlock, cleanLine } from "./input";
import { createOrder } from "./office";
import { loadOrder, photoLinks, photoValidator } from "./orders";
import { isPublicToken } from "./publicToken";
import { dateOf, startOfDay } from "./recurringVisits";
import {
  auditQuote,
  loadQuote,
  notifyQuote,
  quoteLabel,
  requireReady,
  type RepairQuote,
} from "./repairQuotes";

// A resposta do cliente ao orçamento de reparo: pelo link, sem entrar no app,
// ou registrada pelo escritório quando ele respondeu por telefone ou WhatsApp.
// Aprovar abre a OS do reparo na hora.

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
const MAX_DESCRIPTION = 2000;

/** O que o cliente vê: sem quem fez o orçamento nem o que é só do escritório. */
export const publicQuoteValidator = v.object({
  number: v.number(),
  /** Versão que está na tela; aprovar outra é recusado. */
  revision: v.number(),
  customerName: v.string(),
  address: v.union(v.string(), v.null()),
  visitAt: v.number(),
  problem: v.string(),
  photos: v.array(photoValidator),
  items: v.array(repairQuoteItem),
  terms: v.union(v.string(), v.null()),
  validUntil: v.union(v.number(), v.null()),
  decision: v.union(
    v.object({ at: v.number(), approved: v.boolean(), name: v.string() }),
    v.null()
  ),
});

async function quoteByToken(ctx: QueryCtx, token: string): Promise<RepairQuote | null> {
  if (!isPublicToken(token)) return null;
  const quote = await ctx.db
    .query("repairQuotes")
    .withIndex("by_token", (q) => q.eq("token", token))
    .first();
  return quote && quote.discardedAt === undefined ? quote : null;
}

export async function openPublicQuote(
  ctx: QueryCtx,
  token: string
): Promise<Infer<typeof publicQuoteValidator> | null> {
  const quote = await quoteByToken(ctx, token);
  if (!quote) return null;
  const { decision } = quote;
  return {
    number: quote.number,
    revision: quote.updatedAt,
    customerName: quote.customerName,
    address: quote.address ?? null,
    visitAt: (await loadOrder(ctx, quote.orderId)).date,
    problem: quote.problem,
    photos: await photoLinks(ctx, quote.photoIds),
    items: quote.items,
    terms: quote.terms ?? null,
    validUntil: quote.validUntil ?? null,
    decision: decision
      ? { at: decision.at, approved: decision.approved, name: decision.name }
      : null,
  };
}

/** O próximo dia útil às 9h de São Paulo: uma data para a OS não se perder até alguém marcar. */
function nextBusinessMorning(now: number): number {
  let day = startOfDay(now) + DAY_MS;
  while (!isBusinessDay(dateOf(day))) day += DAY_MS;
  return day + 9 * HOUR_MS;
}

/** O que o técnico do reparo precisa saber, sem os preços. */
function repairDescription(quote: RepairQuote, approvedBy: string): string {
  const items = quote.items.map(
    ({ quantity, unit, description }) =>
      `- ${quantity.toLocaleString("pt-BR")} ${unit} ${description}`
  );
  return [`Reparo aprovado por ${approvedBy}.`, ...items, "", quote.problem]
    .join("\n")
    .slice(0, MAX_DESCRIPTION)
    .trim();
}

/** O local da visita, se ainda atende este cliente: um arquivado não pode impedir a aprovação. */
async function repairSite(
  ctx: QueryCtx,
  quote: RepairQuote,
  customerId: Id<"customers">
): Promise<Id<"maintenanceSites"> | undefined> {
  const { siteId } = await loadOrder(ctx, quote.orderId);
  const site = siteId ? await ctx.db.get("maintenanceSites", siteId) : null;
  return site?.active && site.customerId === customerId ? site._id : undefined;
}

type Answer = { approved: boolean; name: string; reason?: string };

/** `actor` assina a OS e o histórico: quem registrou ou, pelo link, quem mandou o orçamento. */
async function recordDecision(
  ctx: MutationCtx,
  quote: RepairQuote,
  answer: Answer,
  actor: Doc<"users">,
  byUserId?: Id<"users">
): Promise<void> {
  const name = cleanLine(answer.name, 80, "Nome");
  if (name.length < 2) throw ruleViolation("Escreva o nome de quem está respondendo");
  const { approved } = answer;
  const reason = approved ? undefined : cleanBlock(answer.reason, 1000, "Motivo") || undefined;
  const { customerId } = quote;
  if (approved) requireReady(quote);
  const repairOrderId =
    approved && customerId
      ? await createOrder(ctx, actor, {
          type: "corrective",
          customerId,
          siteId: await repairSite(ctx, quote, customerId),
          address: quote.address,
          description: repairDescription(quote, name),
          scheduledFor: nextBusinessMorning(Date.now()),
          repairQuoteId: quote._id,
        })
      : undefined;
  await ctx.db.patch("repairQuotes", quote._id, {
    decision: { at: Date.now(), approved, name, reason, byUserId },
    repairOrderId,
  });
  await auditQuote(ctx, actor, quote, "decide", {
    details: `${approved ? "Aprovado" : "Recusado"} por ${name}${reason ? `: ${reason}` : ""}`,
    source: byUserId ? undefined : "cliente",
  });
  await notifyQuote(
    ctx,
    quote,
    approved
      ? {
          title: "Cliente aprovou o reparo",
          body: `${quoteLabel(quote)}. Aprovado por ${name}. Marque o técnico e a data.`,
        }
      : {
          title: "Cliente recusou o reparo",
          body: `${quoteLabel(quote)}. ${reason ?? `Recusado por ${name}, sem motivo.`}`,
        },
    byUserId
  );
}

/** Resposta pelo link. Repetir a mesma resposta (toque duplo, rede ruim) não faz nada. */
export async function decideByLink(
  ctx: MutationCtx,
  input: Answer & { token: string; revision: number }
): Promise<void> {
  const quote = await quoteByToken(ctx, input.token);
  if (!quote) throw notFound("Este orçamento não está mais disponível");
  if (quote.decision) {
    if (quote.decision.approved === input.approved) return;
    throw ruleViolation("Este orçamento já foi respondido. Fale com a RLP para mudar.");
  }
  if (quote.updatedAt !== input.revision) {
    throw ruleViolation("O orçamento mudou depois que você abriu. Confira de novo antes de responder.");
  }
  if (isQuoteExpired(quote.validUntil ?? null, Date.now())) {
    throw ruleViolation("Este orçamento venceu. Peça um novo à RLP.");
  }
  const actor = await ctx.db.get("users", quote.ownerId ?? quote.createdByUserId);
  if (!actor) throw notFound("Este orçamento não está mais disponível");
  await recordDecision(ctx, quote, input, actor);
}

/** O cliente respondeu por outro caminho; vale também para um orçamento vencido. */
export async function recordAnswer(
  ctx: MutationCtx,
  user: Doc<"users">,
  input: Answer & { quoteId: Id<"repairQuotes"> }
): Promise<void> {
  const identity = await ctx.auth.getUserIdentity();
  if (identity && getAgentTokenClaims(identity)) {
    throw ruleViolation("Só uma pessoa registra a resposta do cliente");
  }
  const quote = await loadQuote(ctx, input.quoteId);
  if (quote.decision) throw ruleViolation("Este orçamento já foi respondido");
  if (quote.discardedAt !== undefined) throw ruleViolation("Este orçamento foi descartado");
  await recordDecision(ctx, quote, input, user, user._id);
}
