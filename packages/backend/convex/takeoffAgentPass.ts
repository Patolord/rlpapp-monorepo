import {
  cancel,
  defineEvent,
  sendEvent,
  start,
  vResultValidator,
  vWorkflowId,
  type WorkflowId,
  WorkflowManager,
} from "@convex-dev/workflow";
import { v } from "convex/values";
import {
  TAKEOFF_PASS_MAX_PLAN_REVISIONS,
  TAKEOFF_PASS_MAX_UNITS,
  type TakeoffPassDecision,
  takeoffPassMaxRuns,
} from "@rlpapp/shared/takeoff/agentPass";
import { components, internal } from "./_generated/api";
import { internalMutation } from "./_generated/server";
import { takeoffAgentMutation, takeoffAgentQuery } from "./lib/rbac";
import {
  acceptPhaseReport,
  acceptTakeoffState,
  approveTakeoffAgentPass,
  cancelTakeoffAgentPass,
  clipPassState,
  clipPassTools,
  closeTakeoffAgentPassAfterWorkflow,
  decideTakeoffAgentPass,
  findActiveTakeoffAgentPass,
  getTakeoffAgentPass,
  openTakeoffAgentPass,
  recordTakeoffAgentPassReport,
  requestTakeoffAgentPassPlanRevision,
  takeoffAgentPassViewValidator,
  takeoffPassDecisionValidator,
  takeoffPassPhaseReportValidator,
  takeoffPassStateValidator,
} from "./model/procurement/takeoffAgentPass";
import {
  runTakeoffAgentServerReading,
  takeoffAgentServerReadingEnabled,
} from "./model/procurement/takeoffAgentReading";
import { takeoffAgentPassPlanSnapshot } from "./schema/procurement";

/**
 * A passada do agente de IA do RLP Takeoff como workflow durável.
 *
 * O workflow é dono da sequência (qual fase roda, quantas vezes, a espera pela
 * aprovação do plano, quando a passada para). Quem enxerga a planta e o
 * takeoff é o editor, no navegador: ele relata em que pé o takeoff está, roda
 * a fase que o workflow mandou e relata como ela terminou. Cada troca é um
 * evento do workflow, então a passada sobrevive a uma página recarregada e
 * fica registrada com as rodadas de cada fase. A marcação roda uma unidade por
 * vez (uma disciplina do orçamento): o estado relatado diz qual é a próxima, a
 * instrução leva a unidade e as rodadas contam por unidade.
 */

const workflow = new WorkflowManager(components.workflow);

/** O editor relata em que pé o takeoff está (a primeira fase cuja saída ainda não vale). */
const takeoffStateEvent = defineEvent({
  name: "takeoffState",
  validator: takeoffPassStateValidator,
});
/** O editor relata como terminou a rodada de fase que o workflow mandou rodar. */
const phaseReportEvent = defineEvent({
  name: "phaseReport",
  validator: takeoffPassPhaseReportValidator,
});
/**
 * A resposta de uma pessoa ao plano: aprovou, ou devolveu pedindo ajustes.
 * É um evento só, com as duas respostas no valor, porque uma espera do
 * workflow (`step.awaitEvent`, @convex-dev/workflow 0.4.8) é por um evento
 * de um nome só: não há como uma espera terminar com um de dois eventos.
 */
const planApprovalEvent = defineEvent({
  name: "planApproval",
  validator: v.object({ answer: v.union(v.literal("approved"), v.literal("revision")) }),
});

/**
 * Voltas do laço: cada rodada de fase é uma, e a espera por uma resposta ao
 * plano também. O limite de rodadas é aplicado em `decide`, e cresce com as
 * unidades da marcação (uma disciplina por rodada); este teto, calculado para
 * o máximo de unidades que a passada conta, só garante que o workflow termina
 * mesmo que o plano seja reaberto, devolvido ou aprovado várias vezes.
 */
const MAX_LOOPS =
  takeoffPassMaxRuns(TAKEOFF_PASS_MAX_UNITS, TAKEOFF_PASS_MAX_PLAN_REVISIONS) * 3;

export const passWorkflow = workflow
  .define({
    args: { passId: v.id("takeoffAgentPasses"), serverReading: v.optional(v.boolean()) },
  })
  .handler(async (step, { passId, serverReading }): Promise<void> => {
    // A leitura no servidor vem antes do laço: a passada começa esperando as páginas
    // que o editor envia, e depois segue como qualquer outra (takeoffAgentReading.ts).
    if (serverReading) await runTakeoffAgentServerReading(step, passId);
    for (let loop = 0; loop < MAX_LOOPS; loop++) {
      const state = await step.awaitEvent(takeoffStateEvent);
      const decision: TakeoffPassDecision = await step.runMutation(
        internal.takeoffAgentPass.decide,
        { passId, state }
      );
      if (decision.kind === "done" || decision.kind === "stuck") return;
      if (decision.kind === "approval") {
        // Aprovado ou devolvido para ajustes, o laço segue igual: quem respondeu já pôs a
        // passada de volta a rodar, na mesma transação do evento, e o editor relata em
        // seguida em que pé o takeoff está (a marcação, ou o plano outra vez).
        await step.awaitEvent(planApprovalEvent);
        continue;
      }
      const report = await step.awaitEvent(phaseReportEvent);
      const goesOn: boolean = await step.runMutation(internal.takeoffAgentPass.recordReport, {
        passId,
        report,
      });
      if (!goesOn) return;
    }
  });

/** Uso interno do workflow: decide o próximo passo e deixa a instrução na passada. */
export const decide = internalMutation({
  args: { passId: v.id("takeoffAgentPasses"), state: takeoffPassStateValidator },
  returns: takeoffPassDecisionValidator,
  handler: async (ctx, { passId, state }) =>
    await decideTakeoffAgentPass(ctx, passId, state),
});

/** Uso interno do workflow: registra como a rodada terminou; devolve se a passada segue. */
export const recordReport = internalMutation({
  args: { passId: v.id("takeoffAgentPasses"), report: takeoffPassPhaseReportValidator },
  returns: v.boolean(),
  handler: async (ctx, { passId, report }) =>
    await recordTakeoffAgentPassReport(ctx, passId, report),
});

/** Uso interno: o workflow terminou; fecha a passada se ela ficou sem um fim próprio. */
export const onWorkflowComplete = internalMutation({
  args: {
    workflowId: vWorkflowId,
    result: vResultValidator,
    context: v.object({ passId: v.id("takeoffAgentPasses") }),
  },
  returns: v.null(),
  handler: async (ctx, { result, context }) => {
    await closeTakeoffAgentPassAfterWorkflow(
      ctx,
      context.passId,
      result.kind === "failed"
        ? { kind: "error", message: result.error }
        : result.kind === "canceled"
          ? { kind: "canceled" }
          : { kind: "success" }
    );
    // as imagens das páginas enviadas para a leitura no servidor saem com a passada
    await ctx.scheduler.runAfter(0, internal.takeoffAgentReading.release, {
      passId: context.passId,
    });
    return null;
  },
});

/** Inicia a passada deste takeoff e o workflow que a conduz. */
export const startPass = takeoffAgentMutation({
  args: {
    takeoffExternalId: v.optional(v.string()),
    takeoffName: v.optional(v.string()),
    workspaceId: v.optional(v.id("takeoffWorkspaces")),
    /** O editor pede a leitura no servidor; só vale com a configuração da empresa ligada. */
    serverReading: v.optional(v.boolean()),
  },
  returns: v.object({ passId: v.id("takeoffAgentPasses") }),
  handler: async (ctx, args) => {
    const serverReading =
      args.serverReading === true && (await takeoffAgentServerReadingEnabled(ctx));
    const { passId, supersededWorkflowIds } = await openTakeoffAgentPass(ctx, ctx.user, {
      ...args,
      serverReading,
    });
    for (const old of supersededWorkflowIds) {
      await cancel(ctx, components.workflow, old as WorkflowId);
    }
    const workflowId = await start(
      ctx,
      internal.takeoffAgentPass.passWorkflow,
      { passId, ...(serverReading ? { serverReading: true } : {}) },
      { onComplete: internal.takeoffAgentPass.onWorkflowComplete, context: { passId } }
    );
    await ctx.db.patch("takeoffAgentPasses", passId, { workflowId });
    return { passId };
  },
});

/** O editor relata em que pé o takeoff está; o workflow responde com a próxima instrução. */
export const reportState = takeoffAgentMutation({
  args: { passId: v.id("takeoffAgentPasses"), state: takeoffPassStateValidator },
  returns: v.null(),
  handler: async (ctx, { passId, state }) => {
    // recusa um envio repetido ou fora de hora antes de ele entrar na fila do workflow
    const workflowId = await acceptTakeoffState(ctx, ctx.user, passId);
    await sendEvent(ctx, components.workflow, {
      ...takeoffStateEvent,
      workflowId: workflowId as WorkflowId,
      value: clipPassState(state),
    });
    return null;
  },
});

/** O editor relata como terminou a rodada de fase da instrução `seq`. */
export const reportPhase = takeoffAgentMutation({
  args: {
    passId: v.id("takeoffAgentPasses"),
    ...takeoffPassPhaseReportValidator.fields,
  },
  returns: v.null(),
  handler: async (ctx, { passId, seq, status, unfinished, tools }) => {
    // um relato repetido ou atrasado não é de nenhuma rodada em andamento: sem efeito
    const workflowId = await acceptPhaseReport(ctx, ctx.user, passId, { seq, status });
    if (!workflowId) return null;
    await sendEvent(ctx, components.workflow, {
      ...phaseReportEvent,
      workflowId: workflowId as WorkflowId,
      value: { seq, status, unfinished, tools: clipPassTools(tools) },
    });
    return null;
  },
});

/**
 * Aprova o plano que a passada apresentou; o workflow segue para a marcação.
 * `plan` é o que o editor diz que o plano continha, guardado para auditoria.
 */
export const approvePlan = takeoffAgentMutation({
  args: {
    passId: v.id("takeoffAgentPasses"),
    plan: v.optional(takeoffAgentPassPlanSnapshot),
  },
  returns: v.null(),
  handler: async (ctx, { passId, plan }) => {
    const workflowId = await approveTakeoffAgentPass(ctx, ctx.user, passId, plan);
    if (workflowId) {
      await sendEvent(ctx, components.workflow, {
        ...planApprovalEvent,
        workflowId: workflowId as WorkflowId,
        value: { answer: "approved" },
      });
    }
    return null;
  },
});

/**
 * Devolve o plano que a passada apresentou, com o que o usuário pede para
 * mudar; a mesma passada volta para a fase de plano. Nada fica aprovado.
 */
export const requestPlanRevision = takeoffAgentMutation({
  args: { passId: v.id("takeoffAgentPasses"), feedback: v.string() },
  returns: v.null(),
  handler: async (ctx, { passId, feedback }) => {
    const workflowId = await requestTakeoffAgentPassPlanRevision(
      ctx,
      ctx.user,
      passId,
      feedback
    );
    if (workflowId) {
      await sendEvent(ctx, components.workflow, {
        ...planApprovalEvent,
        workflowId: workflowId as WorkflowId,
        value: { answer: "revision" },
      });
    }
    return null;
  },
});

/** Encerra a passada em andamento (o usuário clicou em Encerrar passada). */
export const cancelPass = takeoffAgentMutation({
  args: { passId: v.id("takeoffAgentPasses") },
  returns: v.null(),
  handler: async (ctx, { passId }) => {
    const workflowId = await cancelTakeoffAgentPass(ctx, ctx.user, passId);
    if (workflowId) await cancel(ctx, components.workflow, workflowId as WorkflowId);
    return null;
  },
});

/** A passada e a instrução atual do workflow para o editor. */
export const get = takeoffAgentQuery({
  args: { passId: v.id("takeoffAgentPasses") },
  returns: takeoffAgentPassViewValidator,
  handler: async (ctx, { passId }) => await getTakeoffAgentPass(ctx, ctx.user, passId),
});

/** A passada em andamento deste usuário neste takeoff, para retomar depois de recarregar. */
export const active = takeoffAgentQuery({
  args: { takeoffExternalId: v.string() },
  returns: v.union(takeoffAgentPassViewValidator, v.null()),
  handler: async (ctx, { takeoffExternalId }) =>
    await findActiveTakeoffAgentPass(ctx, ctx.user, takeoffExternalId),
});
