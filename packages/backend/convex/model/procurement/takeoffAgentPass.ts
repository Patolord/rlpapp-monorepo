import { v } from "convex/values";
import {
  decideTakeoffPassStep,
  type TakeoffPassDecision,
  type TakeoffPassPhaseReport,
  type TakeoffPassState,
} from "@rlpapp/shared/takeoff/agentPass";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { notFound, ruleViolation } from "../../lib/domainErrors";
import {
  takeoffAgentPassInstruction,
  takeoffAgentPassPhase,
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
 */

const MAX_NAME_LEN = 200;
const MAX_MISSING = 12;
const MAX_MISSING_LEN = 600;
const MAX_TOOLS = 200;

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
  approvedAt: v.union(v.number(), v.null()),
  errorMessage: v.union(v.string(), v.null()),
  startedAt: v.number(),
  endedAt: v.union(v.number(), v.null()),
});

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

function passView(pass: Doc<"takeoffAgentPasses">) {
  return {
    id: pass._id,
    status: pass.status,
    phase: pass.phase ?? null,
    runs: pass.runs,
    instruction: pass.instruction ?? null,
    approvedAt: pass.approvedAt ?? null,
    errorMessage: pass.errorMessage ?? null,
    startedAt: pass.startedAt,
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
  return passView(await ownedTakeoffAgentPass(ctx, user, passId));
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
  const recent = await ctx.db
    .query("takeoffAgentPasses")
    .withIndex("by_takeoffExternalId_and_startedAt", (q) =>
      q.eq("takeoffExternalId", takeoffExternalId)
    )
    .order("desc")
    .take(10);
  const pass = recent.find((p) => p.userId === user._id && isActivePass(p));
  return pass ? passView(pass) : null;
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
    const recent = await ctx.db
      .query("takeoffAgentPasses")
      .withIndex("by_takeoffExternalId_and_startedAt", (q) =>
        q.eq("takeoffExternalId", takeoffExternalId)
      )
      .order("desc")
      .take(10);
    for (const old of recent) {
      if (old.userId !== user._id || !isActivePass(old)) continue;
      await ctx.db.patch("takeoffAgentPasses", old._id, {
        status: "canceled",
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
        updatedAt: now,
      });
      break;
    case "approval":
      await ctx.db.patch("takeoffAgentPasses", passId, {
        status: "awaiting_approval",
        phase: "planning",
        instruction: { seq, kind: "approval" },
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
        updatedAt: now,
        endedAt: now,
      });
      break;
    case "done":
      await ctx.db.patch("takeoffAgentPasses", passId, {
        status: "done",
        instruction: { seq, kind: "done" },
        updatedAt: now,
        endedAt: now,
      });
      break;
  }
  return decision;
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
    updatedAt: now,
    endedAt: now,
  });
  return false;
}

/** A aprovação do plano, com quem aprovou: só se aprova o que está esperando. */
export async function approveTakeoffAgentPass(
  ctx: MutationCtx,
  user: Doc<"users">,
  passId: Id<"takeoffAgentPasses">
): Promise<Doc<"takeoffAgentPasses">> {
  const pass = await ownedTakeoffAgentPass(ctx, user, passId);
  if (pass.status !== "awaiting_approval") {
    throw ruleViolation("Esta passada não tem um plano aguardando aprovação.");
  }
  const now = Date.now();
  await ctx.db.patch("takeoffAgentPasses", passId, {
    approvedAt: now,
    approvedByUserId: user._id,
    updatedAt: now,
  });
  return pass;
}

/** O workflow recebeu a aprovação: a passada volta a esperar o editor. */
export async function resumeTakeoffAgentPassAfterApproval(
  ctx: MutationCtx,
  passId: Id<"takeoffAgentPasses">
): Promise<void> {
  await passOfWorkflow(ctx, passId);
  await ctx.db.patch("takeoffAgentPasses", passId, {
    status: "running",
    updatedAt: Date.now(),
  });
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
    updatedAt: now,
    endedAt: now,
  });
  return pass.workflowId ?? null;
}

/**
 * O workflow terminou sem a passada ter chegado a um fim próprio: ele falhou
 * ou foi cancelado por fora. Uma passada já encerrada fica como está.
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
