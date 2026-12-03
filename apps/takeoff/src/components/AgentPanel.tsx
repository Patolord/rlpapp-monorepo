import {
  findTakeoffAgentModel,
  formatUsdFromCents,
  formatUsdFromMicroUsd,
  usdCentsToMicroUsd,
} from "@rlpapp/shared/takeoff/agentModels";
import { isTakeoffAgentRunPurpose } from "@rlpapp/shared/takeoff/agentRunPurpose";
import clsx from "clsx";
import {
  AlertCircle,
  AlertTriangle,
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  ListChecks,
  Loader2,
  LogIn,
  MessageSquarePlus,
  Minimize2,
  Play,
  RefreshCw,
  SendHorizontal,
  Sparkles,
  Square,
  WifiOff,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { estimateTranscriptContext } from "../lib/agent/llm/compaction";
import type { TranscriptMessage, TranscriptToolItem } from "../lib/agent/llm/transcript";
import { WORKFLOW_PHASES, workflowStatus } from "../lib/agent/workflow";
import { buildAiReviewPlan } from "../lib/aiReviewPlan";
import { useDoc } from "../lib/session";
import { useStore } from "../store";
import { AgentMarkingUnits } from "./AgentMarkingUnits";
import { AgentPassElsewhereNotice, useAgentPassElsewhere } from "./AgentPassElsewhere";
import { AgentPlanCard } from "./AgentPlanCard";
import { AgentReadingNotice } from "./AgentReadingNotice";
import { Button } from "./ui";

const CONTINUE_PROMPT =
  "Continue exatamente de onde parou, sem refazer o que já foi criado na planta.";

function formatTokenShort(tokens: number): string {
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(1).replace(".", ",")}M`;
  if (tokens >= 1_000) return `${Math.round(tokens / 1_000)}k`;
  return String(tokens);
}

const STARTER_PROMPTS = [
  "Verifique a escala e liste os ambientes desta página",
  "Conte os equipamentos e difusores desta página",
  "Revise as marcações e aponte o que ainda falta",
];

async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to execCommand fallback for non-secure or restricted webviews.
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

function CopyTextButton({ text, label = "Copiar mensagem" }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    },
    [],
  );

  const onCopy = () => {
    void copyToClipboard(text).then((ok) => {
      if (!ok) {
        useStore.getState().setStatus("Não foi possível copiar");
        return;
      }
      setCopied(true);
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => setCopied(false), 1500);
    });
  };

  return (
    <button
      type="button"
      onClick={onCopy}
      title={copied ? "Copiado" : label}
      aria-label={copied ? "Copiado" : label}
      className={clsx(
        "select-none flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] transition hover:bg-neutral-800 hover:text-neutral-200 focus-visible:opacity-100",
        copied
          ? "text-emerald-600 opacity-100"
          : "text-neutral-500 opacity-60 group-hover:opacity-100",
      )}
    >
      {copied ? <Check size={11} /> : <Copy size={11} />}
      {copied ? "Copiado" : "Copiar"}
    </button>
  );
}

function ToolActivityRow({ item }: { item: TranscriptToolItem }) {
  return (
    <div className="flex items-start gap-1.5 text-[11px] leading-snug text-neutral-400">
      {item.status === "running" ? (
        <Loader2 size={12} className="mt-0.5 shrink-0 animate-spin text-violet-400" />
      ) : item.status === "error" ? (
        <AlertCircle size={12} className="mt-0.5 shrink-0 text-amber-400" />
      ) : (
        <Check size={12} className="mt-0.5 shrink-0 text-emerald-400" />
      )}
      <span className={clsx("min-w-0 cursor-text", item.status === "error" && "text-amber-300/90")}>
        {item.status === "running" ? item.label : (item.summary ?? item.label)}
      </span>
    </div>
  );
}

function MessageBubble({
  message,
  isStreaming,
  canContinue,
  onContinue,
}: {
  message: TranscriptMessage;
  isStreaming: boolean;
  canContinue: boolean;
  onContinue: () => void;
}) {
  if (message.role === "user" && message.phase) {
    // written by the app to open a phase of a pass, or a task of its own outside the pass (the
    // lessons of a review): a marker in the chat, not a user's message
    const ofPass = !isTakeoffAgentRunPurpose(message.phase.id);
    return (
      <div
        title={message.text}
        className="select-none flex items-center gap-2 text-[10px] font-medium uppercase tracking-wider text-violet-700"
      >
        <span className="h-px flex-1 bg-violet-300/70" />
        <span>
          {ofPass ? "Fase: " : ""}
          {message.phase.label}
          {message.phase.attempt > 1 ? ` · ${message.phase.attempt}ª rodada` : ""}
        </span>
        <span className="h-px flex-1 bg-violet-300/70" />
      </div>
    );
  }
  if (message.role === "user") {
    return (
      <div className="group flex flex-col items-end gap-0.5">
        <div className="max-w-[88%] cursor-text whitespace-pre-wrap break-words rounded-lg bg-orange-500/15 px-3 py-2 text-xs text-neutral-100 ring-1 ring-orange-400/30">
          {message.text}
        </div>
        {message.text && <CopyTextButton text={message.text} />}
      </div>
    );
  }

  const tools = message.tools ?? [];
  return (
    <div className="flex flex-col gap-1.5">
      {tools.length > 0 && (
        <div className="flex flex-col gap-1 rounded-md border border-neutral-800 bg-neutral-950/70 px-2.5 py-2">
          {tools.map((t) => (
            <ToolActivityRow key={t.id} item={t} />
          ))}
        </div>
      )}
      {message.text ? (
        <div className="group flex flex-col items-start gap-0.5">
          <div className="w-full cursor-text whitespace-pre-wrap break-words rounded-lg bg-neutral-800/70 px-3 py-2 text-xs leading-relaxed text-neutral-100 ring-1 ring-neutral-700/60">
            {message.text}
          </div>
          {!isStreaming && <CopyTextButton text={message.text} label="Copiar resposta" />}
        </div>
      ) : isStreaming ? (
        <div className="flex items-center gap-1.5 px-1 text-[11px] text-neutral-400">
          <Loader2 size={12} className="animate-spin text-violet-600" />
          Analisando a planta…
        </div>
      ) : null}
      {message.notice && !isStreaming && (
        <div
          className={clsx(
            "flex flex-col gap-1.5 rounded-md border px-2.5 py-2 text-[11px]",
            message.notice.kind === "error"
              ? "border-red-400/60 bg-red-500/10 text-red-700"
              : message.notice.kind === "warning"
                ? "border-amber-400/70 bg-amber-500/10 text-amber-800"
                : "border-neutral-700 bg-neutral-800/60 text-neutral-300",
          )}
        >
          <div className="flex items-start gap-1.5">
            <AlertTriangle size={12} className="mt-0.5 shrink-0" />
            <span className="cursor-text leading-snug">{message.notice.text}</span>
          </div>
          {message.notice.canContinue && canContinue && (
            <div className="flex justify-end">
              <button
                type="button"
                onClick={onContinue}
                className="select-none flex items-center gap-1 rounded bg-violet-600 px-2 py-1 text-[11px] font-medium text-white hover:bg-violet-700"
              >
                <Play size={10} className="fill-current" />
                Continuar
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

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
    compactAgentConversation,
    stopAgentRun,
    clearAgentConversation,
    endAgentPass,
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

  const modelMeta = agentStatus ? findTakeoffAgentModel(agentStatus.model) : undefined;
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
  // while the app drives the pass, the phase it is running; otherwise where the takeoff stands
  const phaseShown = passPhase ?? workflow?.phase;
  const phaseAt = workflow?.finished
    ? WORKFLOW_PHASES.length
    : WORKFLOW_PHASES.findIndex((p) => p.id === phaseShown);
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
        <div className="flex flex-col gap-1.5 border-b border-neutral-800/80 bg-neutral-950/50 px-3 py-1.5 text-[11px] text-neutral-400">
          <div className="flex items-center justify-between gap-2">
            <span className="truncate font-medium text-neutral-300">
              {modelMeta?.label ?? agentStatus.model}
            </span>
            <span
              className="shrink-0 font-mono"
              title={`Seu uso no mês (${agentStatus.month}): ${formatUsdFromMicroUsd(agentStatus.userUsedMicroUsd)}${agentStatus.userBudgetUsdCents > 0 ? ` de ${formatUsdFromCents(agentStatus.userBudgetUsdCents)}` : " (sem limite)"} · Empresa: ${formatUsdFromMicroUsd(agentStatus.companyUsedMicroUsd)}${agentStatus.companyBudgetUsdCents > 0 ? ` de ${formatUsdFromCents(agentStatus.companyBudgetUsdCents)}` : " (sem limite)"}`}
            >
              {formatUsdFromMicroUsd(agentStatus.userUsedMicroUsd)} /{" "}
              {agentStatus.userBudgetUsdCents > 0
                ? formatUsdFromCents(agentStatus.userBudgetUsdCents)
                : "Sem limite"}
            </span>
          </div>
          {contextStatus && (
            <div className="flex items-center gap-2">
              <div
                className="flex min-w-0 flex-1 items-center gap-1.5"
                title={`Contexto usado: ~${formatTokenShort(contextStatus.usedTokens)} de ${formatTokenShort(contextStatus.contextWindowTokens)} tokens (${contextStatus.percent}%)${contextStatus.measuredTokens ? " · medido no último turno" : " · estimado"} · ${contextStatus.activeMessages} mensagens ativas${contextStatus.compactedCount > 0 ? ` · ${contextStatus.compactedCount} compactadas` : ""}`}
              >
                <span
                  className={clsx(
                    "shrink-0 text-[10px]",
                    contextStatus.health === "new_chat_suggested"
                      ? "font-semibold text-red-700"
                      : contextStatus.health === "compact_suggested"
                        ? "font-medium text-amber-700"
                        : "text-neutral-500",
                  )}
                >
                  Contexto
                </span>
                <div className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-neutral-800">
                  <div
                    className={clsx(
                      "h-full rounded-full transition-all",
                      contextStatus.health === "new_chat_suggested"
                        ? "bg-red-500"
                        : contextStatus.health === "compact_suggested"
                          ? "bg-amber-500"
                          : "bg-violet-500",
                    )}
                    style={{ width: `${Math.max(4, contextStatus.percent)}%` }}
                  />
                </div>
                <span
                  className={clsx(
                    "shrink-0 font-mono text-[10px]",
                    contextStatus.health === "new_chat_suggested"
                      ? "font-semibold text-red-700"
                      : contextStatus.health === "compact_suggested"
                        ? "font-medium text-amber-700"
                        : "text-neutral-400",
                  )}
                >
                  {contextStatus.percent}% ({formatTokenShort(contextStatus.usedTokens)}/
                  {formatTokenShort(contextStatus.contextWindowTokens)})
                </span>
              </div>
              {contextStatus.canCompact && canSend && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void compactAgentConversation()}
                  title="Resumir mensagens antigas com a IA para liberar contexto"
                  className="flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium text-violet-700 ring-1 ring-violet-400/60 hover:bg-violet-500/15 disabled:opacity-40"
                >
                  {compacting ? (
                    <Loader2 size={10} className="animate-spin" />
                  ) : (
                    <Minimize2 size={10} />
                  )}
                  {compacting ? "Compactando…" : "Compactar"}
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* Phases of the pass under way (see lib/agent/workflow.ts) */}
      {workflow && (
        <div className="flex flex-col gap-1 border-b border-neutral-800/80 bg-neutral-950/50 px-3 py-1.5 text-[10px]">
          <ol aria-label="Fases da passada do agente" className="flex items-center gap-1">
            {WORKFLOW_PHASES.map((p, i) => (
              <li
                key={p.id}
                aria-current={i === phaseAt ? "step" : undefined}
                className={clsx(
                  "flex min-w-0 flex-1 items-center justify-center gap-1 rounded px-1 py-0.5",
                  i < phaseAt
                    ? "text-emerald-600"
                    : i === phaseAt
                      ? "bg-violet-500/15 font-semibold text-violet-700 ring-1 ring-violet-400/60"
                      : "text-neutral-500",
                )}
              >
                {i < phaseAt && <Check size={10} className="shrink-0" />}
                <span className="truncate">{p.label}</span>
              </li>
            ))}
          </ol>
          <AgentMarkingUnits project={project} phase={workflow.phase} />
          <div className="flex items-center justify-between gap-2">
            <span className="min-w-0 truncate text-neutral-400">
              {workflow.finished
                ? "Passada concluída"
                : workflow.awaitingApproval
                  ? "Plano aguardando a sua aprovação"
                  : workflow.revisionRequested
                    ? "Plano devolvido com ajustes"
                    : `Inventário: ${workflow.inventory} ${workflow.inventory === 1 ? "linha" : "linhas"}${
                        workflow.pending > 0
                          ? ` · ${workflow.pending} ${workflow.pending === 1 ? "pendência" : "pendências"}`
                          : ""
                      }`}
            </span>
            {canContinuePass && canStartPass && (
              <button
                type="button"
                onClick={() => void runAgentPass()}
                title="O app retoma a passada da fase em que o takeoff está"
                className="flex shrink-0 items-center gap-1 rounded bg-violet-600 px-1.5 py-0.5 font-medium text-white hover:bg-violet-700"
              >
                <Play size={9} className="fill-current" />
                Continuar passada
              </button>
            )}
            <button
              type="button"
              disabled={busy}
              onClick={endAgentPass}
              title="Encerrar a passada: as fases e o inventário saem do takeoff, as marcações ficam"
              className="shrink-0 rounded px-1.5 py-0.5 text-neutral-400 hover:bg-neutral-800 hover:text-neutral-100 disabled:opacity-30"
            >
              Encerrar passada
            </button>
          </div>
        </div>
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
        <div
          className={clsx(
            "flex flex-col gap-1.5 border-t px-3 py-2 text-[11px]",
            contextStatus.health === "new_chat_suggested"
              ? "border-red-400/60 bg-red-500/10 text-red-800"
              : "border-amber-400/70 bg-amber-500/10 text-amber-800",
          )}
        >
          <div className="flex items-start gap-1.5">
            <AlertTriangle size={12} className="mt-0.5 shrink-0" />
            <span className="leading-snug">
              {contextStatus.health === "new_chat_suggested"
                ? `Contexto quase cheio (~${contextStatus.percent}%). Recomendamos abrir um novo chat — o agente continua lendo tudo o que já foi marcado na planta.`
                : `Histórico ficando longo (~${contextStatus.percent}% do contexto). Compacte a conversa para economizar tokens ou abra um novo chat.`}
            </span>
          </div>
          <div className="flex flex-wrap items-center justify-end gap-1.5">
            {contextStatus.canCompact && (
              <button
                type="button"
                onClick={() => void compactAgentConversation()}
                className={clsx(
                  "flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium",
                  contextStatus.health === "compact_suggested"
                    ? "bg-amber-600 text-white hover:bg-amber-700"
                    : "bg-neutral-950 text-neutral-200 ring-1 ring-neutral-700 hover:bg-neutral-800",
                )}
              >
                <Minimize2 size={11} />
                {contextStatus.health === "new_chat_suggested"
                  ? "Compactar e continuar"
                  : "Compactar"}
              </button>
            )}
            <button
              type="button"
              onClick={() => void clearAgentConversation()}
              className={clsx(
                "flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium",
                contextStatus.health === "new_chat_suggested"
                  ? "bg-red-600 text-white hover:bg-red-700"
                  : "bg-neutral-950 text-neutral-200 ring-1 ring-neutral-700 hover:bg-neutral-800",
              )}
            >
              <MessageSquarePlus size={11} />
              Abrir novo chat
            </button>
          </div>
        </div>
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
      <div className="border-t border-neutral-800 p-2.5">
        <div className="flex items-end gap-1.5 rounded-lg border border-neutral-700 bg-neutral-950 p-1.5 focus-within:border-violet-500/60">
          <textarea
            rows={2}
            value={draft}
            disabled={!canSend || busy}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                submit();
              }
            }}
            placeholder={
              compacting
                ? "Compactando histórico…"
                : canSend
                  ? "Peça algo sobre esta planta… (Enter envia)"
                  : "Agente indisponível no momento"
            }
            className="max-h-32 min-h-[2.75rem] min-w-0 flex-1 resize-none bg-transparent px-1.5 py-1 text-xs text-neutral-100 placeholder:text-neutral-500 focus:outline-none disabled:opacity-50"
          />
          {busy ? (
            <button
              type="button"
              onClick={stopAgentRun}
              title="Interromper agente"
              aria-label="Interromper agente"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-red-500/20 text-red-700 ring-1 ring-red-500/40 hover:bg-red-500/30"
            >
              <Square size={13} className="fill-current" />
            </button>
          ) : (
            <button
              type="button"
              disabled={!canSend || !draft.trim()}
              onClick={() => submit()}
              title="Enviar mensagem"
              aria-label="Enviar mensagem"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-violet-600 text-white hover:bg-violet-500 disabled:bg-neutral-800 disabled:text-neutral-500"
            >
              <SendHorizontal size={14} />
            </button>
          )}
        </div>
        <p className="mt-1.5 text-[10px] text-neutral-500">
          Marcações da IA entram como sugestão — revise antes de aprovar.
        </p>
      </div>
    </aside>
  );
}
