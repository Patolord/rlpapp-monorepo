import { v } from "convex/values";
import { contratosMutation, contratosQuery } from "./lib/rbac";
import {
  approveProposal,
  approveProposalArgs,
  approveProposalResult,
} from "./model/sales/approval";
import {
  getProposal,
  listProposals,
  proposalDetailValidator,
  proposalSummaryValidator,
  saveProposalTerms,
} from "./model/sales/proposals";
import { undoApproval } from "./model/sales/undoApproval";
import { proposalTerms } from "./schema/sales";

// Propostas ao cliente: o orçamento publicado pelo Takeoff vira proposta e,
// aprovado, vira obra, contrato, custo por disciplina e lista de compras.

/** Orçamentos publicados e em que pé está cada proposta. */
export const list = contratosQuery({
  args: {},
  returns: v.array(proposalSummaryValidator),
  handler: (ctx) => listProposals(ctx),
});

/** A proposta de um orçamento, com o custo por aba e o que a aprovação sugere. */
export const get = contratosQuery({
  args: { takeoffId: v.id("takeoffs") },
  returns: v.union(proposalDetailValidator, v.null()),
  handler: (ctx, { takeoffId }) => getProposal(ctx, takeoffId),
});

/** Grava as condições impressas na proposta (campo vazio não sai). */
export const saveTerms = contratosMutation({
  args: { takeoffId: v.id("takeoffs"), terms: proposalTerms },
  returns: v.null(),
  handler: async (ctx, args) => {
    await saveProposalTerms(ctx, ctx.user, args);
    return null;
  },
});

/**
 * Registra que o cliente aprovou e cria, de uma vez, a obra, o contrato, o custo orçado por disciplina, os serviços de
 * campo e a lista de compras. Só as abas informadas entram. Exige também
 * `obras.gestao`.
 */
export const approve = contratosMutation({
  args: approveProposalArgs,
  returns: approveProposalResult,
  handler: (ctx, args) => approveProposal(ctx, ctx.user, args),
});

/**
 * Desfaz a aprovação feita por engano: exclui o contrato, devolve o custo orçado
 * e arquiva a obra que ela criou. Recusado depois de OC, pedido de material,
 * medição ou serviço de campo. Exige também `obras.gestao`.
 */
export const undoApprove = contratosMutation({
  args: { takeoffId: v.id("takeoffs") },
  returns: v.null(),
  handler: async (ctx, { takeoffId }) => {
    await undoApproval(ctx, ctx.user, takeoffId);
    return null;
  },
});
