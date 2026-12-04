import { formatUsdFromCents, usdCentsToMicroUsd } from "@rlpapp/shared/takeoff/agentModels";
import {
  BookOpen,
  ChevronDown,
  ChevronRight,
  ListChecks,
  Loader2,
  LogIn,
  MessageSquarePlus,
  Minimize2,
  Play,
  RefreshCw,
  Sparkles,
  WifiOff,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { estimateTranscriptContext } from "../lib/agent/llm/compaction";
import { workflowStatus } from "../lib/agent/workflow";
import { buildAiReviewPlan } from "../lib/aiReviewPlan";
import { useDoc } from "../lib/session";
import { useStore } from "../store";
import { AgentComposer } from "./AgentComposer";
import { MessageBubble } from "./AgentMessageBubble";
import { AgentPassElsewhereNotice, useAgentPassElsewhere } from "./AgentPassElsewhere";
import { AgentPassPhases } from "./AgentPassPhases";
import { AgentPlanCard } from "./AgentPlanCard";
import { AgentReadingNotice } from "./AgentReadingNotice";
import { AgentContextBanner, AgentStatusStrip } from "./AgentStatusStrip";
import { Button } from "./ui";

const CONTINUE_PROMPT =
  "Continue exatamente de onde parou, sem refazer o que já foi criado na planta.";

const STARTER_PROMPTS = [
  "Verifique a escala e liste os ambientes desta página",
  "Conte os equipamentos e difusores desta página",
  "Revise as marcações e aponte o que ainda falta",
];

/**
 * Built-in AI assistant side panel. Runs the local tool loop against the open
 * PDF and Zustand store while routing model calls through the company proxy.
 */
export function AgentPanel() {
  const open = useStore((s) => s.agentPanelOpen);
  const account = useStore((s) => s.account);
  const agentStatus = useStore((s) => s.agentStatus);
  const agentStatusLoading = useStore((s) => s.agentStatusLoading);
  const agentStatusError = useStore((s) => s.agentStatusError);
  const transcript = useStore((s) => s.agentTranscript);
  const running = useStore((s) => s.agentRunning);
  const compacting = useStore((s) => s.agentCompacting);
  const liveContextTokens = useStore((s) => s.agentLiveContextTokens);
  const passActive = useStore((s) => s.agentPassActive);
  const passPhase = useStore((s) => s.agentPassPhase);
  const agentError = useStore((s) => s.agentError);
  const proposals = useStore(
    (s) => s.agentMemory.entries.filter((e) => e.status === "proposta").length,
  );
  const project = useStore((s) => s.project);
  const catalog = useStore((s) => s.catalog);
  const aiReviewOpen = useStore((s) => s.aiReviewOpen);
  const numPages = useDoc((s) => s.numPages);

  const reviewPlan = useMemo(
    () => (open && !running ? buildAiReviewPlan(project, catalog) : null),
    [open, running, project, catalog],
  );
  const workflow = useMemo(() => (open ? workflowStatus(project) : null), [open, project]);
  const contextStatus = useMemo(
    () =>
      open
        ? estimateTranscriptContext(transcript, agentStatus?.model, {
            liveContextTokens,
            running,
            instructionsExtra: agentStatus?.instructionsExtra,
          })
        : null,
    [
      open,
      transcript,
      agentStatus?.model,
      agentStatus?.instructionsExtra,
      liveContextTokens,
      running,
    ],
  );

  const {
    setAgentPanelOpen,
    setAgentDialogOpen,
    setAiReviewOpen,
    refreshAgentStatus,
    sendAgentMessage,
    clearAgentConversation,
    runAgentPass,
    signIn,
  } = useStore.getState();

  const [draft, setDraft] = useState("");
  const [summaryExpanded, setSummaryExpanded] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  // the pass of this takeoff that another tab or session drives, or left waiting for approval
  const passElsewhere = useAgentPassElsewhere(open);

  const scrollSignature = `${open}:${transcript.messages.length}:${transcript.messages.at(-1)?.text.length ?? 0}:${transcript.messages.at(-1)?.tools?.length ?? 0}`;

  useEffect(() => {
    if (!scrollSignature.startsWith("true:")) return;
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [scrollSignature]);

  if (!open) return null;

  const companyOverBudget =
    agentStatus !== null &&
    agentStatus.companyBudgetUsdCents > 0 &&
    agentStatus.companyUsedMicroUsd >= usdCentsToMicroUsd(agentStatus.companyBudgetUsdCents);
  const userOverBudget =
    agentStatus !== null &&
    agentStatus.userBudgetUsdCents > 0 &&
    agentStatus.userUsedMicroUsd >= usdCentsToMicroUsd(agentStatus.userBudgetUsdCents);

  const canSend =
    account.status === "signedIn" &&
    !account.offline &&
    Boolean(agentStatus?.hasPermission && agentStatus.enabled) &&
    !companyOverBudget &&
    !userOverBudget;

  // a pass holds the panel between its phases too, not only while a turn runs
  const busy = running || compacting || passActive;
  const canContinuePass =
    canSend && !busy && Boolean(workflow) && !workflow?.finished && !workflow?.awaitingApproval;
  // the buttons that start or go on with a pass are not offered on top of one that is being
  // driven somewhere else (the store refuses it too, whatever asks)
  const canStartPass = canSend && passElsewhere?.kind !== "running";

  const submit = (text = draft) => {
    const clean = text.trim();
    if (!clean || !canSend || busy) return;
    setDraft("");
    void sendAgentMessage(clean);
  };

  return (
    <aside
      aria-label="Agente de IA"
      className="flex w-[22rem] shrink-0 flex-col border-l border-neutral-800 bg-neutral-900 text-neutral-100"
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-2 border-b border-neutral-800 px-3 py-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <Sparkles size={15} className="shrink-0 text-violet-400" />
          <span className="truncate text-xs font-semibold">Agente de IA</span>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setAgentDialogOpen(true)}
            title="Memória da empresa e configurações avançadas (MCP)"
            className="flex items-center gap-1 rounded px-1.5 py-1 text-[11px] text-neutral-400 hover:bg-neutral-800 hover:text-neutral-100"
          >
            <BookOpen size={13} />
            Memória
            {proposals > 0 && (
              <span className="rounded bg-violet-500/20 px-1 font-mono text-[10px] text-violet-300">
                {proposals}
              </span>
            )}
          </button>
          <button
            type="button"
            disabled={busy || (transcript.messages.length === 0 && !transcript.summary)}
            onClick={() => void clearAgentConversation()}
            title="Abrir novo chat limpo neste takeoff (mantém todas as marcações na planta)"
            aria-label="Novo chat"
            className="flex items-center gap-1 rounded px-1.5 py-1 text-[11px] text-neutral-400 hover:bg-neutral-800 hover:text-neutral-100 disabled:opacity-30"
          >
            <MessageSquarePlus size={13} />
            Novo
          </button>
          <button
            type="button"
            onClick={() => setAgentPanelOpen(false)}
            title="Fechar painel de IA"
            aria-label="Fechar painel de IA"
            className="rounded p-1 text-neutral-400 hover:bg-neutral-800 hover:text-neutral-100"
          >
            <X size={14} />
          </button>
        </div>
      </div>

      {/* Status strip (model + monthly budget + context usage meter) */}
      {account.status === "signedIn" && !account.offline && agentStatus && (
        <AgentStatusStrip
          agentStatus={agentStatus}
          contextStatus={contextStatus}
          canSend={canSend}
          busy={busy}
          compacting={compacting}
        />
      )}

      {/* Phases of the pass under way (see lib/agent/workflow.ts) */}
      {workflow && (
        <AgentPassPhases
          workflow={workflow}
          project={project}
          passPhase={passPhase}
          busy={busy}
          canContinue={canContinuePass && canStartPass}
        />
      )}

      <AgentPassElsewhereNotice elsewhere={passElsewhere} />
      <AgentReadingNotice />

      {/* Body */}
      <div
        ref={scrollRef}
        className="select-text flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3"
      >
        {account.status !== "signedIn" ? (
          <div className="my-auto flex flex-col items-center gap-3 rounded-lg border border-neutral-800 bg-neutral-950/60 p-4 text-center text-xs">
            <LogIn size={20} className="text-neutral-400" />
            <p className="text-neutral-300">
              Entre com a sua conta da RLP para usar o agente de IA diretamente nas plantas.
            </p>
            <Button
              variant="primary"
              className="select-none"
              disabled={account.status === "signingIn"}
              onClick={() => void signIn()}
            >
              {account.status === "signingIn" ? "Conectando…" : "Entrar com conta da empresa"}
            </Button>
          </div>
        ) : account.offline ? (
          <div className="my-auto flex flex-col items-center gap-2 rounded-lg border border-neutral-800 bg-neutral-950/60 p-4 text-center text-xs text-neutral-400">
            <WifiOff size={20} className="text-amber-400" />
            <p>Sem conexão com o servidor. O agente de IA precisa de internet para responder.</p>
          </div>
        ) : agentStatusLoading && !agentStatus ? (
          <div className="my-auto flex items-center justify-center gap-2 text-xs text-neutral-400">
            <Loader2 size={14} className="animate-spin" />
            Carregando configuração da IA…
          </div>
        ) : agentStatusError && !agentStatus ? (
          <div className="my-auto flex flex-col items-center gap-2 rounded-lg border border-red-500/30 bg-red-500/10 p-4 text-center text-xs text-red-300">
            <p>Não foi possível carregar o status da IA: {agentStatusError}</p>
            <Button className="select-none" onClick={() => void refreshAgentStatus()}>
              <RefreshCw size={13} /> Tentar novamente
            </Button>
          </div>
        ) : agentStatus && !agentStatus.hasPermission ? (
          <div className="my-auto flex flex-col gap-2 rounded-lg border border-neutral-800 bg-neutral-950/60 p-4 text-xs text-neutral-300">
            <p className="font-medium text-neutral-100">Acesso não liberado</p>
            <p className="text-neutral-400">
              Sua conta precisa da permissão <span className="font-mono">takeoff.agente</span> para
              usar a IA embutida. Peça a liberação a um administrador no painel web.
            </p>
          </div>
        ) : agentStatus && !agentStatus.enabled ? (
          <div className="my-auto flex flex-col gap-2 rounded-lg border border-neutral-800 bg-neutral-950/60 p-4 text-xs text-neutral-300">
            <p className="font-medium text-neutral-100">Agente de IA desativado</p>
            <p className="text-neutral-400">
              O agente está desativado nas configurações da empresa. Um administrador pode ativá-lo
              em <span className="text-neutral-200">App Takeoff → IA</span> no painel web.
            </p>
          </div>
        ) : (
          <>
            {(companyOverBudget || userOverBudget) && agentStatus && (
              <div className="flex flex-col gap-1 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-200">
                <p className="font-medium">Limite mensal atingido</p>
                <p className="text-amber-200/80">
                  {companyOverBudget
                    ? `O limite mensal da empresa (${formatUsdFromCents(agentStatus.companyBudgetUsdCents)}) foi atingido neste mês.`
                    : `Seu limite mensal (${formatUsdFromCents(agentStatus.userBudgetUsdCents)}) foi atingido neste mês.`}
                </p>
              </div>
            )}
            {transcript.summary && (
              <div className="rounded-md border border-violet-300/70 bg-violet-500/10 text-[11px] text-violet-900">
                <button
                  type="button"
                  onClick={() => setSummaryExpanded((v) => !v)}
                  className="select-none flex w-full items-center justify-between gap-2 px-2.5 py-1.5 text-left font-medium"
                >
                  <span className="flex items-center gap-1.5 truncate">
                    <Minimize2 size={11} className="shrink-0 text-violet-700" />
                    Resumo compactado
                    {transcript.compactedCount
                      ? ` (${transcript.compactedCount} mensagens anteriores)`
                      : ""}
                  </span>
                  {summaryExpanded ? (
                    <ChevronDown size={12} className="shrink-0" />
                  ) : (
                    <ChevronRight size={12} className="shrink-0" />
                  )}
                </button>
                {summaryExpanded && (
                  <div className="cursor-text whitespace-pre-wrap border-t border-violet-300/60 px-2.5 py-2 text-[11px] leading-relaxed text-neutral-200">
                    {transcript.summary}
                  </div>
                )}
              </div>
            )}
            {transcript.messages.length === 0 ? (
              <div className="flex flex-col gap-3">
                <p className="text-xs leading-relaxed text-neutral-400">
                  Peça para ler escalas, criar ambientes, contar equipamentos ou revisar o
                  levantamento. Tudo entra como sugestão tracejada para você aceitar, editar ou
                  descartar.
                </p>
                {numPages > 0 ? (
                  <div className="flex flex-col gap-1.5">
                    {!workflow && (
                      <button
                        type="button"
                        disabled={!canStartPass || busy}
                        onClick={() => void runAgentPass()}
                        title="O app conduz a passada em fases: leitura, plano (com a sua aprovação), marcação e conferência"
                        className="select-none flex items-center justify-center gap-1.5 rounded-md bg-violet-600 px-2.5 py-2 text-xs font-medium text-white hover:bg-violet-700 disabled:bg-neutral-800 disabled:text-neutral-500"
                      >
                        <Play size={11} className="fill-current" />
                        Fazer o levantamento completo
                      </button>
                    )}
                    <span className="text-[10px] font-medium uppercase tracking-wider text-neutral-500">
                      Sugestões para começar
                    </span>
                    {STARTER_PROMPTS.map((starter) => (
                      <button
                        key={starter}
                        type="button"
                        disabled={!canSend || busy}
                        onClick={() => submit(starter)}
                        className="select-none rounded-md border border-neutral-800 bg-neutral-950/60 px-2.5 py-2 text-left text-xs text-neutral-300 transition hover:border-violet-500/40 hover:bg-neutral-800/80 hover:text-neutral-100 disabled:opacity-40"
                      >
                        {starter}
                      </button>
                    ))}
                  </div>
                ) : (
                  <p className="rounded-md border border-neutral-800 bg-neutral-950/50 p-2.5 text-[11px] text-neutral-400">
                    Abra um PDF para o agente conseguir visualizar e marcar a planta.
                  </p>
                )}
              </div>
            ) : (
              transcript.messages.map((m, idx) => (
                <MessageBubble
                  key={m.id}
                  message={m}
                  isStreaming={running && idx === transcript.messages.length - 1}
                  canContinue={canSend && !busy && idx === transcript.messages.length - 1}
                  // a pass goes on from the takeoff, through the app; a chat turn, from the chat
                  onContinue={() =>
                    canContinuePass ? void runAgentPass() : submit(CONTINUE_PROMPT)
                  }
                />
              ))
            )}
            {compacting && (
              <div className="flex items-center gap-1.5 rounded-md border border-violet-300/70 bg-violet-500/10 px-2.5 py-2 text-[11px] text-violet-800">
                <Loader2 size={12} className="animate-spin text-violet-600" />
                Compactando histórico com a IA para liberar contexto…
              </div>
            )}
          </>
        )}

        {agentError && (
          <div className="cursor-text rounded-md border border-red-500/40 bg-red-500/10 px-2.5 py-2 text-[11px] text-red-300">
            {agentError}
          </div>
        )}
      </div>

      {/* Context health banner: suggest compacting or opening a new chat */}
      {!busy && canSend && contextStatus && contextStatus.health !== "ok" && (
        <AgentContextBanner contextStatus={contextStatus} />
      )}

      {/* Pending suggestions bridge into structured per-location review; the plan comes first */}
      {!busy && !workflow?.awaitingApproval && reviewPlan && reviewPlan.totalPending > 0 && (
        <div className="flex items-center justify-between gap-2 border-t border-violet-300 bg-violet-500/10 px-3 py-2 text-[11px]">
          <span className="min-w-0 truncate text-violet-800">
            <strong>{reviewPlan.totalPending}</strong>{" "}
            {reviewPlan.totalPending === 1 ? "sugestão" : "sugestões"} em{" "}
            <strong>{reviewPlan.sections.length}</strong>{" "}
            {reviewPlan.sections.length === 1 ? "local" : "locais"}
          </span>
          <button
            type="button"
            onClick={() => setAiReviewOpen(!aiReviewOpen)}
            className="flex shrink-0 items-center gap-1 rounded bg-violet-600 px-2 py-1 font-medium text-white hover:bg-violet-700"
          >
            <ListChecks size={12} />
            {aiReviewOpen ? "Ocultar revisão" : "Revisar por local"}
          </button>
        </div>
      )}

      {/* Starting a pass from a chat that already has messages (the empty chat has its own button) */}
      {!busy && canStartPass && !workflow && numPages > 0 && transcript.messages.length > 0 && (
        <div className="flex items-center justify-between gap-2 border-t border-neutral-800 px-3 py-2 text-[11px]">
          <span className="min-w-0 text-neutral-400">O app conduz a passada em fases.</span>
          <button
            type="button"
            onClick={() => void runAgentPass()}
            className="flex shrink-0 items-center gap-1 rounded bg-violet-600 px-2 py-1 font-medium text-white hover:bg-violet-700"
          >
            <Play size={10} className="fill-current" />
            Fazer o levantamento completo
          </button>
        </div>
      )}

      {/* Checkpoint of the pass: the plan is approved here before any quantity is marked */}
      {!busy && workflow?.awaitingApproval && <AgentPlanCard canRun={canSend} />}

      {/* Composer */}
      <AgentComposer
        draft={draft}
        onDraftChange={setDraft}
        canSend={canSend}
        busy={busy}
        compacting={compacting}
        onSubmit={() => submit()}
      />
    </aside>
  );
}
