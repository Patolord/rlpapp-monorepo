/**
 * What the runs of the built-in agent share outside the store. The chat slice (agentChat.ts),
 * the turn (agentTurn.ts) and the pass (agentPass.ts) lock, stop and write the transcript
 * through what is here, so none of them has to import another.
 */
import { refusalMessage } from "../lib/account/convex";
import type { PhaseTurn } from "../lib/agent/pass/runner";

/** A turn that never ran: refused, signed out, or the takeoff was replaced first. */
export const TURN_NOT_RUN: PhaseTurn = { status: "skipped", tools: [] };

export const agentRun = {
  /** The turn or the compaction under way, for Stop to cancel it. */
  activeAbortController: null as AbortController | null,
  /** The pass under way, for Stop to end it between two phases too, not only during a turn. */
  activePassAbort: null as AbortController | null,
  /** Goes up with every transcript put in the store: a read from disk begun before is dropped. */
  transcriptRev: 0,
};

let msgSeq = 0;
export const nextId = (prefix: string) => `${prefix}_${Date.now()}_${++msgSeq}`;

export function transcriptKeyOf(projectId: string | undefined): string {
  return projectId?.trim() || "unsaved";
}

export function friendlyAgentError(err: unknown): string {
  const msg = refusalMessage(err);
  if (/Limite mensal da empresa/i.test(msg)) return msg;
  if (/Seu limite mensal/i.test(msg)) return msg;
  if (/desativado pela empresa/i.test(msg)) return msg;
  if (/401|UNAUTHENTICATED|Sessão inválida/i.test(msg)) {
    return "Sua sessão expirou. Clique em Entrar no topo e tente novamente.";
  }
  if (/403|FORBIDDEN|Permissão/i.test(msg)) {
    return "Sua conta não tem permissão para usar o agente de IA.";
  }
  if (/429/i.test(msg)) {
    return "Muitas chamadas simultâneas ou limite atingido. Aguarde um instante e tente novamente.";
  }
  return msg || "Ocorreu um erro ao conversar com o agente de IA.";
}
