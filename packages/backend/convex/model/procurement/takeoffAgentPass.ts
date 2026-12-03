import { v } from "convex/values";
import {
  decideTakeoffPassStep,
  TAKEOFF_PASS_PLAN_FEEDBACK_MAX,
  TAKEOFF_PASS_PLAN_SUMMARY_MAX,
  type TakeoffPassDecision,
  type TakeoffPassPhaseReport,
  type TakeoffPassPlanSnapshot,
  type TakeoffPassState,
} from "@rlpapp/shared/takeoff/agentPass";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { notFound, ruleViolation } from "../../lib/domainErrors";
import {
  takeoffAgentPassExpectedEvent,
  takeoffAgentPassInstruction,
  takeoffAgentPassPhase,
  takeoffAgentPassPlanSnapshot,
  takeoffAgentPassStatus,
} from "../../schema/procurement";

/**
 * A passada do agente de IA conduzida pelo backend (`takeoffAgentPasses`).
 *
 * O workflow (takeoffAgentPass.ts) é dono da sequência: qual fase roda,
 * quantas vezes, quando a passada espera a aprovação do plano e quando para.
 * O editor é quem enxerga a planta e o takeoff, então ele relata em que pé o
 * takeoff está e executa a fase que o workflow manda. Este arquivo guarda as
 * transições de estado, que o workflow aplica passo a passo.
 *
 * Editor e workflow conversam por eventos, que ficam numa fila. Para a fila
 * nunca receber um evento repetido ou fora de hora (um clique duplo, um
 * reenvio depois de falha de rede), a passada guarda o único evento que aceita
 * agora (`expectedEvent`), e quem envia confere e troca esse campo na mesma
 * mutation que enfileira o evento (as funções `accept*`).
 */

const MAX_NAME_LEN = 200;
const MAX_MISSING = 12;
const MAX_MISSING_LEN = 600;
const MAX_TOOLS = 200;
/** Teto das contagens de um plano aprovado: nenhum takeoff chega perto, e o campo fica limitado. */
const MAX_PLAN_COUNT = 10_000;

/** Em que pé o takeoff está, como o editor relata (`TakeoffPassState`). */
export const takeoffPassStateValidator = v.union(
  v.object({
    kind: v.literal("phase"),
    phase: takeoffAgentPassPhase,
    missing: v.array(v.string()),
  }),
  v.object({ kind: v.literal("approval") }),
  v.object({ kind: v.literal("done") })
);

/** Como terminou uma rodada de fase (`TakeoffPassPhaseReport`), com a instrução a que responde. */
export const takeoffPassPhaseReportValidator = v.object({
  seq: v.number(),
  status: v.union(
    v.literal("completed"),
    v.literal("aborted"),
    v.literal("error"),
    v.literal("skipped")
  ),
  unfinished: v.boolean(),
  tools: v.array(v.string()),
});

export const takeoffPassDecisionValidator = v.union(
  v.object({
    kind: v.literal("run"),
    phase: takeoffAgentPassPhase,
    attempt: v.number(),
  }),
  v.object({ kind: v.literal("approval") }),
  v.object({ kind: v.literal("done") }),
  v.object({
    kind: v.literal("stuck"),
    phase: takeoffAgentPassPhase,
    missing: v.array(v.string()),
  })
);

/** A passada como o editor e o painel a leem. */
export const takeoffAgentPassViewValidator = v.object({
  id: v.id("takeoffAgentPasses"),
  status: takeoffAgentPassStatus,
  phase: v.union(takeoffAgentPassPhase, v.null()),
  runs: v.number(),
  instruction: v.union(takeoffAgentPassInstruction, v.null()),
  /** O evento que a passada aceita agora; null enquanto o workflow decide ou depois do fim. */
  expects: v.union(takeoffAgentPassExpectedEvent, v.null()),
  approvedAt: v.union(v.number(), v.null()),
  /** Vezes que o usuário devolveu o plano pedindo ajustes. */
  planRevisions: v.number(),
  errorMessage: v.union(v.string(), v.null()),
  startedAt: v.number(),
  /**
   * O último sinal de que a passada está sendo conduzida: um evento dela ou
   * uma chamada ao modelo da rodada em andamento. É por ele que outra aba sabe
   * se a passada segue viva ou foi largada por uma aba que fechou.
   */
  lastActivityAt: v.number(),
  endedAt: v.union(v.number(), v.null()),
});

/**
 * O que a passada guarda sobre o plano, para quem audita uma execução: o que
 * foi aprovado e quando, e os ajustes pedidos antes disso.
 */
export const takeoffAgentPassPlanAuditValidator = v.object({
  approvedAt: v.union(v.number(), v.null()),
  approvedPlan: v.union(takeoffAgentPassPlanSnapshot, v.null()),
  revisions: v.number(),
  lastRevisionFeedback: v.union(v.string(), v.null()),
  lastRevisionAt: v.union(v.number(), v.null()),
});

export function takeoffAgentPassPlanAudit(pass: Doc<"takeoffAgentPasses">) {
  return {
    approvedAt: pass.approvedAt ?? null,
    approvedPlan: pass.approvedPlan ?? null,
    revisions: pass.planRevisions ?? 0,
    lastRevisionFeedback: pass.planRevisionFeedback ?? null,
    lastRevisionAt: pass.planRevisionAt ?? null,
  };
}

const ACTIVE: ReadonlySet<Doc<"takeoffAgentPasses">["status"]> = new Set([
  "running",
  "awaiting_approval",
]);

export const isActivePass = (pass: Doc<"takeoffAgentPasses">): boolean =>
  ACTIVE.has(pass.status);

const clip = (value: string | undefined, max: number): string | undefined => {
  const clean = value?.trim();
  return clean ? clean.slice(0, max) : undefined;
};

async function passView(ctx: QueryCtx, pass: Doc<"takeoffAgentPasses">) {
  // a rodada de fase não mexe na passada enquanto roda, mas cada chamada ao
  // modelo atualiza a execução dela ao começar e ao terminar
  const lastRun = await ctx.db
    .query("takeoffAgentRuns")
    .withIndex("by_passId_and_startedAt", (q) => q.eq("passId", pass._id))
    .order("desc")
    .first();
  return {
    id: pass._id,
    status: pass.status,
    phase: pass.phase ?? null,
    runs: pass.runs,
    instruction: pass.instruction ?? null,
    expects: pass.expectedEvent ?? null,
    approvedAt: pass.approvedAt ?? null,
    planRevisions: pass.planRevisions ?? 0,
    errorMessage: pass.errorMessage ?? null,
    startedAt: pass.startedAt,
    lastActivityAt: Math.max(pass.updatedAt, lastRun?.updatedAt ?? 0),
    endedAt: pass.endedAt ?? null,
  };
}

/** A passada, só para quem a iniciou. */
export async function ownedTakeoffAgentPass(
  ctx: QueryCtx | MutationCtx,
  user: Doc<"users">,
  passId: Id<"takeoffAgentPasses">
): Promise<Doc<"takeoffAgentPasses">> {
  const pass = await ctx.db.get("takeoffAgentPasses", passId);
  if (!pass || pass.userId !== user._id) {
    throw notFound("Passada do agente não encontrada.");
  }
  return pass;
}

export async function getTakeoffAgentPass(
  ctx: QueryCtx,
  user: Doc<"users">,
  passId: Id<"takeoffAgentPasses">
) {
  return await passView(ctx, await ownedTakeoffAgentPass(ctx, user, passId));
}

/** As passadas mais recentes deste usuário neste takeoff. */
async function recentPassesOf(
  ctx: QueryCtx | MutationCtx,
  user: Doc<"users">,
  takeoffExternalId: string
) {
  return await ctx.db
    .query("takeoffAgentPasses")
    .withIndex("by_takeoffExternalId_and_userId_and_startedAt", (q) =>
      q.eq("takeoffExternalId", takeoffExternalId).eq("userId", user._id)
    )
    .order("desc")
    .take(10);
}

/**
 * A passada em andamento deste usuário neste takeoff, para o editor retomá-la
 * depois de recarregar a página. Null quando não há.
 */
export async function findActiveTakeoffAgentPass(
  ctx: QueryCtx,
  user: Doc<"users">,
  takeoffExternalId: string
) {
  const pass = (await recentPassesOf(ctx, user, takeoffExternalId)).find(isActivePass);
  return pass ? await passView(ctx, pass) : null;
}

/**
 * Cria a passada e encerra as que este usuário ainda tinha em andamento no
 * mesmo takeoff: só uma conduz o editor de cada vez. Devolve as substituídas
 * para quem chama cancelar os workflows delas.
 */
export async function openTakeoffAgentPass(
  ctx: MutationCtx,
  user: Doc<"users">,
  args: {
    takeoffExternalId?: string;
    takeoffName?: string;
    workspaceId?: Id<"takeoffWorkspaces">;
  }
): Promise<{ passId: Id<"takeoffAgentPasses">; supersededWorkflowIds: string[] }> {
  const now = Date.now();
  const takeoffExternalId = clip(args.takeoffExternalId, 120);
  const supersededWorkflowIds: string[] = [];
  if (takeoffExternalId) {
    for (const old of await recentPassesOf(ctx, user, takeoffExternalId)) {
      if (!isActivePass(old)) continue;
      await ctx.db.patch("takeoffAgentPasses", old._id, {
        status: "canceled",
        expectedEvent: undefined,
        updatedAt: now,
        endedAt: now,
      });
      if (old.workflowId) supersededWorkflowIds.push(old.workflowId);
    }
  }
  const passId = await ctx.db.insert("takeoffAgentPasses", {
    userId: user._id,
    takeoffExternalId,
    takeoffName: clip(args.takeoffName, MAX_NAME_LEN),
    workspaceId: args.workspaceId,
    status: "running",
    attempts: {},
    runs: 0,
    // o workflow começa esperando o editor dizer em que pé o takeoff está
    expectedEvent: "takeoffState",
    startedAt: now,
    updatedAt: now,
  });
  return { passId, supersededWorkflowIds };
}

/** O workflow sempre encontra a passada que ele mesmo conduz. */
async function passOfWorkflow(ctx: MutationCtx, passId: Id<"takeoffAgentPasses">) {
  const pass = await ctx.db.get("takeoffAgentPasses", passId);
  if (!pass) {
    // eslint-disable-next-line no-restricted-syntax -- invariante: o workflow nasce junto com a passada e ela não é apagada
    throw new Error(`takeoffAgentPasses ${passId} sumiu com o workflow em andamento`);
  }
  return pass;
}

/**
 * O editor quer dizer em que pé o takeoff está. Só vale quando é isso que a
 * passada espera; aceito, a passada deixa de esperar qualquer evento até o
 * workflow decidir. Devolve o workflow a que o evento vai.
 */
export async function acceptTakeoffState(
  ctx: MutationCtx,
  user: Doc<"users">,
  passId: Id<"takeoffAgentPasses">
): Promise<string> {
  const pass = await ownedTakeoffAgentPass(ctx, user, passId);
  if (!isActivePass(pass) || !pass.workflowId) {
    throw ruleViolation("Esta passada já foi encerrada.");
  }
  if (pass.expectedEvent !== "takeoffState") {
    throw ruleViolation(
      pass.expectedEvent === "planApproval"
        ? "Esta passada espera a aprovação do plano."
        : "Esta passada não espera o estado do takeoff agora."
    );
  }
  await ctx.db.patch("takeoffAgentPasses", passId, {
    expectedEvent: undefined,
    updatedAt: Date.now(),
  });
  return pass.workflowId;
}

/**
 * Decide o próximo passo a partir do que o editor relatou e deixa a instrução
 * na passada. As rodadas contam aqui, no backend: o editor não pode rodar uma
 * fase mais vezes do que a passada permite.
 */
export async function decideTakeoffAgentPass(
  ctx: MutationCtx,
  passId: Id<"takeoffAgentPasses">,
  state: TakeoffPassState
): Promise<TakeoffPassDecision> {
  const pass = await passOfWorkflow(ctx, passId);
  const decision = decideTakeoffPassStep(state, pass.attempts, pass.runs);
  const now = Date.now();
  const seq = (pass.instruction?.seq ?? 0) + 1;
  const missing = (list: readonly string[]) =>
    list.slice(0, MAX_MISSING).map((m) => m.slice(0, MAX_MISSING_LEN));
  switch (decision.kind) {
    case "run":
      await ctx.db.patch("takeoffAgentPasses", passId, {
        status: "running",
        phase: decision.phase,
        attempts: { ...pass.attempts, [decision.phase]: decision.attempt },
        runs: pass.runs + 1,
        instruction: { seq, kind: "run", phase: decision.phase, attempt: decision.attempt },
        expectedEvent: "phaseReport",
        updatedAt: now,
      });
      break;
    case "approval":
      await ctx.db.patch("takeoffAgentPasses", passId, {
        status: "awaiting_approval",
        phase: "planning",
        instruction: { seq, kind: "approval" },
        expectedEvent: "planApproval",
        updatedAt: now,
      });
      break;
    case "stuck":
      await ctx.db.patch("takeoffAgentPasses", passId, {
        status: "stuck",
        phase: decision.phase,
        instruction: {
          seq,
          kind: "stuck",
          phase: decision.phase,
          missing: missing(decision.missing),
        },
        expectedEvent: undefined,
        updatedAt: now,
        endedAt: now,
      });
      break;
    case "done":
      await ctx.db.patch("takeoffAgentPasses", passId, {
        status: "done",
        instruction: { seq, kind: "done" },
        expectedEvent: undefined,
        updatedAt: now,
        endedAt: now,
      });
      break;
  }
  return decision;
}

/**
 * O editor quer relatar a rodada da instrução `seq`. Só vale para a rodada em
 * andamento, e uma vez: aceito, a passada volta a esperar o estado do takeoff
 * (a rodada terminou por conta própria) ou nada (ela foi interrompida, e a
 * passada vai parar). Null para um relato repetido ou atrasado, que não é de
 * nenhuma rodada em andamento.
 */
export async function acceptPhaseReport(
  ctx: MutationCtx,
  user: Doc<"users">,
  passId: Id<"takeoffAgentPasses">,
  report: { seq: number; status: TakeoffPassPhaseReport["status"] }
): Promise<string | null> {
  const pass = await ownedTakeoffAgentPass(ctx, user, passId);
  const current = pass.instruction;
  if (
    !isActivePass(pass) ||
    !pass.workflowId ||
    pass.expectedEvent !== "phaseReport" ||
    current?.kind !== "run" ||
    current.seq !== report.seq
  ) {
    return null;
  }
  await ctx.db.patch("takeoffAgentPasses", passId, {
    expectedEvent: report.status === "completed" ? "takeoffState" : undefined,
    updatedAt: Date.now(),
  });
  return pass.workflowId;
}

/**
 * Registra como a rodada terminou. Devolve se a passada segue: uma rodada que
 * não terminou por conta própria (interrompida, com erro, sem começar) encerra
 * a passada ali, e o usuário decide se continua.
 */
export async function recordTakeoffAgentPassReport(
  ctx: MutationCtx,
  passId: Id<"takeoffAgentPasses">,
  report: TakeoffPassPhaseReport
): Promise<boolean> {
  const pass = await passOfWorkflow(ctx, passId);
  const now = Date.now();
  if (report.status === "completed") {
    await ctx.db.patch("takeoffAgentPasses", passId, { updatedAt: now });
    return true;
  }
  await ctx.db.patch("takeoffAgentPasses", passId, {
    status: "stopped",
    instruction: {
      seq: (pass.instruction?.seq ?? 0) + 1,
      kind: "stopped",
      ...(pass.phase ? { phase: pass.phase } : {}),
    },
    expectedEvent: undefined,
    updatedAt: now,
    endedAt: now,
  });
  return false;
}

/**
 * A aprovação do plano, com quem aprovou. Só se aprova o plano que a passada
 * está esperando, e uma vez: na mesma transação a passada volta a rodar e a
 * esperar o estado do takeoff, então um segundo clique não enfileira outra
 * aprovação (que aprovaria sozinha um plano reaberto mais tarde). `plan` é o
 * que o editor diz que o plano continha: fica na passada, para se saber
 * depois o que foi aprovado. Devolve o workflow a que o evento vai.
 */
export async function approveTakeoffAgentPass(
  ctx: MutationCtx,
  user: Doc<"users">,
  passId: Id<"takeoffAgentPasses">,
  plan?: TakeoffPassPlanSnapshot
): Promise<string | null> {
  const pass = await planAwaitingAnswer(ctx, user, passId);
  const now = Date.now();
  await ctx.db.patch("takeoffAgentPasses", passId, {
    status: "running",
    expectedEvent: "takeoffState",
    approvedAt: now,
    approvedByUserId: user._id,
    ...(plan ? { approvedPlan: clipPlanSnapshot(plan) } : {}),
    updatedAt: now,
  });
  return pass.workflowId ?? null;
}

/**
 * O usuário devolve o plano pedindo ajustes, em vez de aprovar. Vale para o
 * mesmo plano que a aprovação valeria, e também uma vez só: na mesma transação
 * a passada volta a rodar e a esperar o estado do takeoff, que agora é a fase
 * de plano outra vez. Nada é gravado como aprovado.
 *
 * As rodadas de plano recomeçam do zero: quem pediu a rodada a mais foi o
 * usuário, então ela não gasta as tentativas que a fase tem para terminar
 * sozinha. O total de rodadas da passada (`TAKEOFF_PASS_MAX_RUNS`) continua
 * valendo, e é o que limita quantas vezes um plano pode ser devolvido.
 * Devolve o workflow a que o evento vai.
 */
export async function requestTakeoffAgentPassPlanRevision(
  ctx: MutationCtx,
  user: Doc<"users">,
  passId: Id<"takeoffAgentPasses">,
  feedback: string
): Promise<string | null> {
  const pass = await planAwaitingAnswer(ctx, user, passId);
  const text = clip(feedback, TAKEOFF_PASS_PLAN_FEEDBACK_MAX);
  if (!text) throw ruleViolation("Descreva o que precisa mudar no plano.");
  const now = Date.now();
  await ctx.db.patch("takeoffAgentPasses", passId, {
    status: "running",
    expectedEvent: "takeoffState",
    attempts: { ...pass.attempts, planning: 0 },
    planRevisions: (pass.planRevisions ?? 0) + 1,
    planRevisionFeedback: text,
    planRevisionAt: now,
    updatedAt: now,
  });
  return pass.workflowId ?? null;
}

/** A passada, quando ela tem um plano esperando a resposta de quem a iniciou. */
async function planAwaitingAnswer(
  ctx: MutationCtx,
  user: Doc<"users">,
  passId: Id<"takeoffAgentPasses">
): Promise<Doc<"takeoffAgentPasses">> {
  const pass = await ownedTakeoffAgentPass(ctx, user, passId);
  if (pass.status !== "awaiting_approval" || pass.expectedEvent !== "planApproval") {
    throw ruleViolation("Esta passada não tem um plano aguardando aprovação.");
  }
  return pass;
}

/** O plano aprovado vem do cliente: resumo aparado e contagens inteiras dentro de um teto. */
function clipPlanSnapshot(plan: TakeoffPassPlanSnapshot): TakeoffPassPlanSnapshot {
  const count = (n: number) =>
    Number.isFinite(n) ? Math.min(MAX_PLAN_COUNT, Math.max(0, Math.trunc(n))) : 0;
  return {
    summary: plan.summary.trim().slice(0, TAKEOFF_PASS_PLAN_SUMMARY_MAX),
    locations: count(plan.locations),
    disciplines: count(plan.disciplines),
    inventory: count(plan.inventory),
    notes: count(plan.notes),
  };
}

/** Encerra uma passada em andamento a pedido do usuário. Devolve o workflow a cancelar. */
export async function cancelTakeoffAgentPass(
  ctx: MutationCtx,
  user: Doc<"users">,
  passId: Id<"takeoffAgentPasses">
): Promise<string | null> {
  const pass = await ownedTakeoffAgentPass(ctx, user, passId);
  if (!isActivePass(pass)) return null;
  const now = Date.now();
  await ctx.db.patch("takeoffAgentPasses", passId, {
    status: "canceled",
    expectedEvent: undefined,
    updatedAt: now,
    endedAt: now,
  });
  return pass.workflowId ?? null;
}

/**
 * O workflow terminou sem a passada ter chegado a um fim próprio: ele falhou,
 * foi cancelado por fora ou esgotou as voltas. Uma passada já encerrada fica
 * como está.
 */
export async function closeTakeoffAgentPassAfterWorkflow(
  ctx: MutationCtx,
  passId: Id<"takeoffAgentPasses">,
  outcome: { kind: "error"; message: string } | { kind: "canceled" } | { kind: "success" }
): Promise<void> {
  const pass = await ctx.db.get("takeoffAgentPasses", passId);
  if (!pass || !isActivePass(pass)) return;
  const now = Date.now();
  await ctx.db.patch("takeoffAgentPasses", passId, {
    status: outcome.kind === "error" ? "error" : outcome.kind === "canceled" ? "canceled" : "stopped",
    ...(outcome.kind === "error" ? { errorMessage: outcome.message.slice(0, 500) } : {}),
    expectedEvent: undefined,
    updatedAt: now,
    endedAt: now,
  });
}

/** O que o editor relata vem do cliente: aparado antes de entrar no diário do workflow. */
export function clipPassState(state: TakeoffPassState): TakeoffPassState {
  if (state.kind !== "phase") return state;
  return {
    ...state,
    missing: state.missing.slice(0, MAX_MISSING).map((m) => m.slice(0, MAX_MISSING_LEN)),
  };
}

export function clipPassTools(tools: readonly string[]): string[] {
  return tools.slice(0, MAX_TOOLS).map((t) => t.slice(0, 64));
}
