import type { api } from "@rlpapp/backend/convex/_generated/api";
import type { FunctionReturnType } from "convex/server";

export type ProposalSummary = FunctionReturnType<typeof api.clientProposals.list>[number];
export type Proposal = NonNullable<FunctionReturnType<typeof api.clientProposals.get>>;
export type ProposalStage = ProposalSummary["stage"];
export type ProposalTerms = Proposal["terms"];

export const PROPOSAL_STAGES: Record<
  ProposalStage,
  { label: string; badge: "info" | "neutral" | "success" }
> = {
  open: { label: "Aguardando cliente", badge: "info" },
  in_project: { label: "Já em obra", badge: "neutral" },
  approved: { label: "Aprovada", badge: "success" },
};

/** As condições na ordem em que saem impressas. */
export const TERM_FIELDS: readonly { key: keyof ProposalTerms; label: string; hint: string }[] = [
  { key: "included", label: "Incluso", hint: "O que está dentro do preço" },
  { key: "excluded", label: "Não incluso", hint: "O que fica por conta do cliente" },
  { key: "paymentTerms", label: "Condições de pagamento", hint: "Ex.: 30% na assinatura e medições mensais" },
  { key: "executionTime", label: "Prazo de execução", hint: "Ex.: 120 dias após a liberação da obra" },
  { key: "validity", label: "Validade da proposta", hint: "Ex.: 30 dias" },
  { key: "notes", label: "Observações", hint: "Qualquer outra condição" },
];
