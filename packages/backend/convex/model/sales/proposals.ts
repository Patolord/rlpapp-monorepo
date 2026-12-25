import { v, type Infer } from "convex/values";
import { disciplineOf } from "@rlpapp/shared/compras/disciplines";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { logAudit } from "../../lib/audit";
import { notFound, ruleViolation } from "../../lib/domainErrors";
import { takeoffBudgetSheet } from "../../schema/procurement";
import { proposalTerms } from "../../schema/sales";
import { resolveContractDirection, resolveContractKind } from "../contracts/rules";
import { normalizeText } from "../kernel/text";
import { findUndoBlocker } from "./undoBlocker";

/** Propostas ao cliente: cada orçamento publicado pelo takeoff é uma. */

const MAX_PROPOSALS = 500;
const MAX_TERM_LENGTH = 4000;

type Terms = Infer<typeof proposalTerms>;

/** O cliente ainda não respondeu; está numa obra sem aprovação pelo app; aprovada. */
export const proposalStage = v.union(
  v.literal("open"),
  v.literal("in_project"),
  v.literal("approved")
);

const proposalSummaryFields = {
  takeoffId: v.id("takeoffs"),
  name: v.string(),
  proposalNumber: v.union(v.string(), v.null()),
  client: v.union(v.string(), v.null()),
  site: v.union(v.string(), v.null()),
  estimator: v.union(v.string(), v.null()),
  publishedAt: v.union(v.number(), v.null()),
  stage: proposalStage,
  /** Preço com BDI de todas as abas; na aprovada, o valor fechado. */
  totalCents: v.number(),
  projectId: v.union(v.id("projects"), v.null()),
  projectName: v.union(v.string(), v.null()),
  projectSlug: v.union(v.string(), v.null()),
};

export const proposalSummaryValidator = v.object(proposalSummaryFields);

export const proposalDetailValidator = v.object({
  ...proposalSummaryFields,
  sheets: v.array(
    v.object({ ...takeoffBudgetSheet.fields, discipline: v.union(v.string(), v.null()) })
  ),
  terms: proposalTerms,
  /** As condições vieram da última proposta salva e ainda não são desta. */
  termsSuggested: v.boolean(),
  approval: v.union(
    v.null(),
    v.object({
      approvedAt: v.number(),
      approvedByName: v.union(v.string(), v.null()),
      contractId: v.union(v.id("contracts"), v.null()),
      sheets: v.array(v.object({ name: v.string(), saleCents: v.number() })),
      /** O orçamento foi publicado de novo depois: contrato e custo não acompanharam. */
      budgetChanged: v.boolean(),
      /** A obra nasceu na aprovação: desfazer a arquiva. */
      createdProject: v.boolean(),
      /** Por que não dá mais para desfazer; null enquanto dá. */
      undoBlocker: v.union(v.string(), v.null()),
    })
  ),
  /** O que a aprovação já pode sugerir. */
  suggestion: v.object({
    legacyNumber: v.number(),
    customerId: v.union(v.id("customers"), v.null()),
    customerName: v.union(v.string(), v.null()),
  }),
});

export async function findProposal(
  ctx: QueryCtx,
  takeoffId: Id<"takeoffs">
): Promise<Doc<"clientProposals"> | null> {
  return await ctx.db
    .query("clientProposals")
    .withIndex("by_takeoffId", (q) => q.eq("takeoffId", takeoffId))
    .unique();
}

export type BudgetTakeoff = Doc<"takeoffs"> & { budget: NonNullable<Doc<"takeoffs">["budget"]> };

export async function requireBudgetTakeoff(
  ctx: QueryCtx,
  takeoffId: Id<"takeoffs">
): Promise<BudgetTakeoff> {
  const takeoff = await ctx.db.get("takeoffs", takeoffId);
  if (!takeoff) throw notFound("Orçamento não encontrado");
  if (!takeoff.budget) {
    throw ruleViolation("Só orçamentos enviados pelo Takeoff viram proposta: este foi digitado no app");
  }
  return takeoff as BudgetTakeoff;
}

async function summarize(
  ctx: QueryCtx,
  takeoff: BudgetTakeoff,
  proposal: Doc<"clientProposals"> | null
) {
  const approval = proposal?.approval;
  const project = takeoff.projectId ? await ctx.db.get("projects", takeoff.projectId) : null;
  return {
    takeoffId: takeoff._id,
    name: takeoff.name,
    proposalNumber: takeoff.budget.proposalNumber ?? null,
    client: takeoff.budget.client ?? null,
    site: takeoff.budget.site ?? null,
    estimator: takeoff.budget.estimator ?? null,
    publishedAt: takeoff.publishedAt ?? null,
    stage: approval ? ("approved" as const) : project ? ("in_project" as const) : ("open" as const),
    totalCents: approval
      ? approval.sheets.reduce((total, sheet) => total + sheet.saleCents, 0)
      : takeoff.budget.sheets.reduce((total, sheet) => total + sheet.proposalCents, 0),
    projectId: project?._id ?? null,
    projectName: project?.name ?? null,
    projectSlug: project ? (project.slug ?? project._id) : null,
  };
}

/** Os orçamentos publicados, do envio mais recente para o mais antigo. */
export async function listProposals(
  ctx: QueryCtx
): Promise<Infer<typeof proposalSummaryValidator>[]> {
  const takeoffs = await ctx.db
    .query("takeoffs")
    .withIndex("by_source_external", (q) => q.eq("source", "desktop"))
    .take(MAX_PROPOSALS);
  const rows = await Promise.all(
    takeoffs
      .filter((t): t is BudgetTakeoff => t.budget !== undefined && t.status !== "archived")
      .map(async (takeoff) => await summarize(ctx, takeoff, await findProposal(ctx, takeoff._id)))
  );
  return rows.sort((a, b) => (b.publishedAt ?? 0) - (a.publishedAt ?? 0));
}

/** O próximo número de obra: um depois do maior já usado. */
async function nextLegacyNumber(ctx: QueryCtx): Promise<number> {
  const last = await ctx.db.query("projects").withIndex("by_legacy_number").order("desc").first();
  return (last?.legacyNumber ?? 0) + 1;
}

/** O cliente do cadastro com o mesmo nome do orçamento, se houver um só ativo. */
async function matchCustomer(ctx: QueryCtx, name: string | undefined) {
  const normalized = normalizeText(name ?? "");
  if (!normalized) return null;
  const matches = await ctx.db
    .query("customers")
    .withIndex("by_name_normalized", (q) => q.eq("nameNormalized", normalized))
    .take(5);
  const active = matches.filter((customer) => customer.active && !customer.archivedAt);
  return active.length === 1 ? active[0]! : null;
}

export async function listBaseSales(
  ctx: QueryCtx,
  projectId: Id<"projects">
): Promise<Doc<"contracts">[]> {
  const contracts = await ctx.db
    .query("contracts")
    .withIndex("by_project", (q) => q.eq("projectId", projectId))
    .take(200);
  return contracts.filter(
    (contract) =>
      resolveContractDirection(contract) === "client_sale" && resolveContractKind(contract) === "base"
  );
}

export async function getProposal(
  ctx: QueryCtx,
  takeoffId: Id<"takeoffs">
): Promise<Infer<typeof proposalDetailValidator> | null> {
  const stored = await ctx.db.get("takeoffs", takeoffId);
  if (!stored?.budget) return null;
  const takeoff = stored as BudgetTakeoff;
  const proposal = await findProposal(ctx, takeoffId);
  const approval = proposal?.approval;
  // As condições mudam pouco de uma proposta para outra: a nova parte da última.
  const latest = proposal
    ? null
    : await ctx.db.query("clientProposals").withIndex("by_updatedAt").order("desc").first();
  const project = takeoff.projectId ? await ctx.db.get("projects", takeoff.projectId) : null;
  const customer = project?.customerId
    ? await ctx.db.get("customers", project.customerId)
    : await matchCustomer(ctx, takeoff.budget.client);
  const approver = approval ? await ctx.db.get("users", approval.approvedByUserId) : null;
  return {
    ...(await summarize(ctx, takeoff, proposal)),
    sheets: takeoff.budget.sheets.map((sheet) => ({
      ...sheet,
      discipline: disciplineOf(sheet.name),
    })),
    terms: proposal?.terms ?? latest?.terms ?? {},
    termsSuggested: Boolean(latest),
    approval: approval
      ? {
          approvedAt: approval.approvedAt,
          approvedByName: approver?.name ?? null,
          contractId: approval.contractId ?? null,
          sheets: approval.sheets,
          budgetChanged: (takeoff.publishedAt ?? 0) > approval.approvedAt,
          createdProject: approval.undo.createdProject,
          undoBlocker: await findUndoBlocker(ctx, takeoffId, approval),
        }
      : null,
    suggestion: {
      legacyNumber: await nextLegacyNumber(ctx),
      customerId: customer?._id ?? null,
      customerName: customer?.name ?? null,
    },
  };
}

function cleanTerms(terms: Terms): Terms {
  const clean: Terms = {};
  for (const key of Object.keys(proposalTerms.fields) as (keyof Terms)[]) {
    const text = terms[key]?.trim();
    if (!text) continue;
    if (text.length > MAX_TERM_LENGTH) {
      throw ruleViolation(`Cada condição da proposta tem até ${MAX_TERM_LENGTH} caracteres`);
    }
    clean[key] = text;
  }
  return clean;
}

/** Grava as condições; depois de aprovada, a proposta fica como o cliente a viu. */
export async function saveProposalTerms(
  ctx: MutationCtx,
  user: Doc<"users">,
  input: { takeoffId: Id<"takeoffs">; terms: Terms }
): Promise<void> {
  const takeoff = await requireBudgetTakeoff(ctx, input.takeoffId);
  const existing = await findProposal(ctx, takeoff._id);
  if (existing?.approval) {
    throw ruleViolation("O cliente já aprovou esta proposta: as condições não mudam mais");
  }
  const fields = { terms: cleanTerms(input.terms), updatedAt: Date.now(), updatedByUserId: user._id };
  let proposalId = existing?._id;
  if (existing) await ctx.db.patch("clientProposals", existing._id, fields);
  else proposalId = await ctx.db.insert("clientProposals", { takeoffId: takeoff._id, ...fields });
  await logAudit(ctx, user, {
    action: existing ? "update" : "create",
    tableName: "clientProposals",
    recordId: proposalId!,
    entityLabel: takeoff.name,
    details: "Condições da proposta",
  });
}
