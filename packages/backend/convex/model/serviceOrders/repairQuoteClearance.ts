import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { getAgentTokenClaims } from "../../lib/agentTokens";
import { ruleViolation } from "../../lib/domainErrors";
import { activeUsersWithPermission } from "../notifications/notify";
import { cleanBlock } from "./input";
import {
  auditQuote,
  loadQuote,
  notifyQuote,
  quoteLabel,
  requireReady,
  statusOf,
  type RepairQuote,
} from "./repairQuotes";

// Todo orçamento passa pela diretoria ou pela engenharia antes de ir ao
// cliente, qualquer que seja o valor. Quem prepara pede; quem tem
// "ordens.orcamentos.aprovar" aprova ou devolve com o que precisa mudar.

async function loadInReview(
  ctx: MutationCtx,
  { quoteId, revision }: { quoteId: Id<"repairQuotes">; revision: number },
  allowed: readonly string[]
): Promise<RepairQuote> {
  const quote = await loadQuote(ctx, quoteId);
  if (!allowed.includes(statusOf(quote, Date.now()))) {
    throw ruleViolation("Este orçamento não está esperando aprovação");
  }
  if (quote.updatedAt !== revision) {
    throw ruleViolation("O orçamento mudou depois que você abriu. Confira de novo.");
  }
  return quote;
}

async function requirePerson(ctx: MutationCtx): Promise<void> {
  const identity = await ctx.auth.getUserIdentity();
  if (identity && getAgentTokenClaims(identity)) {
    throw ruleViolation("Só uma pessoa aprova ou devolve um orçamento");
  }
}

export async function submitQuote(
  ctx: MutationCtx,
  user: Doc<"users">,
  quoteId: Id<"repairQuotes">
): Promise<void> {
  const quote = await loadQuote(ctx, quoteId);
  if (statusOf(quote, Date.now()) !== "draft") {
    throw ruleViolation("Este orçamento já foi para aprovação");
  }
  requireReady(quote);
  await ctx.db.patch("repairQuotes", quoteId, {
    submitted: { at: Date.now(), byUserId: user._id },
    returned: undefined,
  });
  await auditQuote(ctx, user, quote, "submit");
  await notifyQuote(
    ctx,
    quote,
    {
      title: "Orçamento de reparo para aprovar",
      body: `${quoteLabel(quote)}. Pedido por ${user.name ?? "alguém do escritório"}.`,
    },
    user._id,
    await activeUsersWithPermission(ctx, "ordens.orcamentos.aprovar")
  );
}

/** Quem aprova também pode aprovar direto o que ainda está em preparo. */
export async function clearQuote(
  ctx: MutationCtx,
  user: Doc<"users">,
  input: { quoteId: Id<"repairQuotes">; revision: number }
): Promise<void> {
  await requirePerson(ctx);
  const quote = await loadInReview(ctx, input, ["draft", "review"]);
  requireReady(quote);
  await ctx.db.patch("repairQuotes", quote._id, {
    cleared: { at: Date.now(), byUserId: user._id },
    returned: undefined,
  });
  await auditQuote(ctx, user, quote, "clear");
  if (quote.submitted) {
    await notifyQuote(
      ctx,
      quote,
      { title: "Orçamento aprovado: pode enviar", body: quoteLabel(quote) },
      user._id,
      [quote.submitted.byUserId]
    );
  }
}

export async function returnQuote(
  ctx: MutationCtx,
  user: Doc<"users">,
  input: { quoteId: Id<"repairQuotes">; revision: number; note: string }
): Promise<void> {
  await requirePerson(ctx);
  const quote = await loadInReview(ctx, input, ["review"]);
  const note = cleanBlock(input.note, 1000, "O que mudar");
  if (!note) throw ruleViolation("Escreva o que precisa mudar");
  await ctx.db.patch("repairQuotes", quote._id, {
    submitted: undefined,
    returned: { at: Date.now(), byUserId: user._id, note },
  });
  await auditQuote(ctx, user, quote, "return", { details: note });
  if (quote.submitted) {
    await notifyQuote(
      ctx,
      quote,
      { title: "Orçamento devolvido para ajuste", body: `${quoteLabel(quote)}. ${note}` },
      user._id,
      [quote.submitted.byUserId]
    );
  }
}
