import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";
import {
  isTakeoffAgentDiagnosticIssue,
  STOP_REASON_LABELS,
  TAKEOFF_AGENT_DIAGNOSTIC_META,
  type TakeoffAgentDiagnosticCode,
} from "@rlpapp/shared/takeoff/agentDiagnostics";
import {
  findTakeoffAgentModel,
  formatUsdFromMicroUsd,
  MAX_AGENT_TOKENS_PER_TURN,
  MAX_AGENT_TURNS_PER_RUN,
} from "@rlpapp/shared/takeoff/agentModels";
import { countTakeoffAgentPhaseOverrides } from "@rlpapp/shared/takeoff/agentPhaseSettings";
import { takeoffAgentRunKindLabel } from "@rlpapp/shared/takeoff/agentRunPurpose";
import {
  AlertTriangle,
  CheckCircle2,
  Eye,
  SlidersHorizontal,
  XCircle,
} from "lucide-react";
import { useMemo, useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { AiRunInspectorSheet } from "./ai-run-inspector-sheet";
import type { TakeoffAgentDashboardData } from "./ai-usage-section";

export type DiagnosticsFilter =
  | "all"
  | "issues"
  | "turn_limit"
  | "max_tokens"
  | "error"
  | "stalled"
  | "aborted"
  | "normal";

function formatDateTimeBrt(ts: number): string {
  return new Intl.DateTimeFormat("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "America/Sao_Paulo",
  }).format(new Date(ts));
}

function formatRunDuration(startedAt: number, endedAt: number | null): string {
  if (!endedAt || endedAt <= startedAt) return "—";
  const sec = Math.round((endedAt - startedAt) / 1000);
  if (sec < 60) return `${sec}s`;
  const min = Math.floor(sec / 60);
  const rem = sec % 60;
  return `${min}m ${String(rem).padStart(2, "0")}s`;
}

function formatTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2).replace(".", ",")}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1).replace(".", ",")}k`;
  return String(n);
}

function diagnosticBadgeProps(code: TakeoffAgentDiagnosticCode): {
  variant: "default" | "secondary" | "destructive" | "outline";
  className?: string;
} {
  const severity = TAKEOFF_AGENT_DIAGNOSTIC_META[code].severity;
  if (severity === "error") return { variant: "destructive" };
  if (severity === "warning") {
    return {
      variant: "outline",
      className:
        "border-amber-500/50 bg-amber-500/10 text-amber-800 dark:text-amber-300",
    };
  }
  if (severity === "ok") {
    return {
      variant: "outline",
      className:
        "border-emerald-500/40 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300",
    };
  }
  return { variant: "secondary" };
}

export function filterDiagnosticRuns(
  runs: TakeoffAgentDashboardData["recentRuns"],
  filter: DiagnosticsFilter,
) {
  if (filter === "all") return runs;
  if (filter === "issues") return runs.filter((r) => isTakeoffAgentDiagnosticIssue(r.diagnostic));
  if (filter === "error") {
    return runs.filter((r) => r.diagnostic === "error" || r.diagnostic === "refusal");
  }
  return runs.filter((r) => r.diagnostic === filter);
}

export function AiDiagnosticsSection({
  data,
  now,
  canWrite,
  onSuggestLimits,
}: {
  data: TakeoffAgentDashboardData;
  now: number;
  canWrite: boolean;
  onSuggestLimits?: (patch: { maxTurnsPerRun?: number; maxTokensPerTurn?: number }) => void;
}) {
  const { diagnostics, recentRuns, settings } = data;
  const [filter, setFilter] = useState<DiagnosticsFilter>("all");
  const [selectedRunId, setSelectedRunId] = useState<Id<"takeoffAgentRuns"> | null>(null);

  const visibleRuns = useMemo(() => filterDiagnosticRuns(recentRuns, filter), [recentRuns, filter]);

  const recommendedTurns = Math.min(
    MAX_AGENT_TURNS_PER_RUN,
    Math.max(settings.maxTurnsPerRun + 40, Math.ceil(diagnostics.maxTurnsObserved * 1.5)),
  );
  const recommendedTokens = Math.min(
    MAX_AGENT_TOKENS_PER_TURN,
    settings.maxTokensPerTurn < 16_384 ? 16_384 : MAX_AGENT_TOKENS_PER_TURN,
  );

  const filterChips: { id: DiagnosticsFilter; label: string; count: number }[] = [
    { id: "all", label: "Todas", count: diagnostics.totalRuns },
    { id: "issues", label: "Com alerta", count: diagnostics.issueRuns },
    { id: "turn_limit", label: "Limite de turnos", count: diagnostics.turnLimit },
    { id: "max_tokens", label: "Max tokens", count: diagnostics.maxTokens },
    { id: "error", label: "Erro / recusa", count: diagnostics.error + diagnostics.refusal },
    { id: "stalled", label: "Travadas", count: diagnostics.stalled },
    { id: "aborted", label: "Interrompidas", count: diagnostics.aborted },
    { id: "normal", label: "Normais", count: diagnostics.normal },
  ];

  const hasPhaseOverrides = countTakeoffAgentPhaseOverrides(settings.phaseOverrides) > 0;

  const hasLimitRecommendations =
    diagnostics.turnLimit > 0 ||
    diagnostics.maxTokens > 0 ||
    diagnostics.nearTurnLimitCount > 0 ||
    diagnostics.nearTokenLimitCount > 0;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 className="text-lg font-semibold">Diagnóstico das execuções</h2>
          <p className="text-xs text-muted-foreground">
            Classificação automática do encerramento das últimas {recentRuns.length} execuções
            (limites de turnos, teto de tokens ou erros no proxy/modelo), com inspeção turno a
            turno.
          </p>
        </div>
      </div>

      {/* Health summary cards */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <button
          type="button"
          onClick={() => setFilter("issues")}
          className={cn(
            "rounded-xl border bg-card p-3.5 text-left transition-colors hover:bg-accent/40",
            filter === "issues" && "ring-2 ring-primary",
          )}
        >
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>Com alerta</span>
            {diagnostics.issueRuns > 0 ? (
              <AlertTriangle className="size-4 text-amber-500" />
            ) : (
              <CheckCircle2 className="size-4 text-emerald-500" />
            )}
          </div>
          <p className="mt-1 font-mono text-2xl font-semibold">
            {diagnostics.issueRuns}
            <span className="ml-1 text-xs font-normal text-muted-foreground">
              / {diagnostics.totalRuns}
            </span>
          </p>
          <p className="mt-0.5 text-[11px] text-muted-foreground">
            {diagnostics.issueRuns === 0
              ? "Nenhum problema nas últimas execuções"
              : "Clique para filtrar execuções com alerta"}
          </p>
        </button>

        <button
          type="button"
          onClick={() => setFilter("turn_limit")}
          className={cn(
            "rounded-xl border bg-card p-3.5 text-left transition-colors hover:bg-accent/40",
            filter === "turn_limit" && "ring-2 ring-primary",
          )}
        >
          <div className="text-xs text-muted-foreground">Limite de turnos</div>
          <p
            className={cn(
              "mt-1 font-mono text-2xl font-semibold",
              diagnostics.turnLimit > 0 && "text-amber-600",
            )}
          >
            {diagnostics.turnLimit}
          </p>
          <p className="mt-0.5 text-[11px] text-muted-foreground">
            Pico: {diagnostics.maxTurnsObserved} / {settings.maxTurnsPerRun} turnos (atual)
          </p>
        </button>

        <button
          type="button"
          onClick={() => setFilter("max_tokens")}
          className={cn(
            "rounded-xl border bg-card p-3.5 text-left transition-colors hover:bg-accent/40",
            filter === "max_tokens" && "ring-2 ring-primary",
          )}
        >
          <div className="text-xs text-muted-foreground">Corte por max_tokens</div>
          <p
            className={cn(
              "mt-1 font-mono text-2xl font-semibold",
              diagnostics.maxTokens > 0 && "text-amber-600",
            )}
          >
            {diagnostics.maxTokens}
          </p>
          <p className="mt-0.5 text-[11px] text-muted-foreground">
            Pico saída: {formatTokens(diagnostics.maxOutputTokensObserved)} /{" "}
            {formatTokens(settings.maxTokensPerTurn)} (atual)
          </p>
        </button>

        <button
          type="button"
          onClick={() => setFilter("error")}
          className={cn(
            "rounded-xl border bg-card p-3.5 text-left transition-colors hover:bg-accent/40",
            filter === "error" && "ring-2 ring-primary",
          )}
        >
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>Erros / recusas</span>
            {diagnostics.error + diagnostics.refusal > 0 && (
              <XCircle className="size-4 text-destructive" />
            )}
          </div>
          <p
            className={cn(
              "mt-1 font-mono text-2xl font-semibold",
              diagnostics.error + diagnostics.refusal > 0 && "text-destructive",
            )}
          >
            {diagnostics.error + diagnostics.refusal}
          </p>
          <p className="mt-0.5 text-[11px] text-muted-foreground">
            {diagnostics.stalled > 0
              ? `+ ${diagnostics.stalled} travada(s)`
              : "Proxy, HTTP ou contexto"}
          </p>
        </button>

        <button
          type="button"
          onClick={() => setFilter("normal")}
          className={cn(
            "rounded-xl border bg-card p-3.5 text-left transition-colors hover:bg-accent/40",
            filter === "normal" && "ring-2 ring-primary",
          )}
        >
          <div className="text-xs text-muted-foreground">Concluídas normalmente</div>
          <p className="mt-1 font-mono text-2xl font-semibold text-emerald-600">
            {diagnostics.normal}
          </p>
          <p className="mt-0.5 text-[11px] text-muted-foreground">
            Encerramento natural (end_turn)
          </p>
        </button>
      </div>

      {/* Actionable recommendation callout when limits/errors are observed */}
      {(hasLimitRecommendations || diagnostics.error > 0 || diagnostics.stalled > 0) && (
        <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-xs text-amber-950 dark:text-amber-100">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 flex-1 space-y-1.5">
              <div className="flex items-center gap-1.5 font-semibold">
                <SlidersHorizontal className="size-3.5 shrink-0" />
                Resumo automático: limite vs. erro
              </div>
              <ul className="list-disc space-y-1 pl-4 text-amber-900/90 dark:text-amber-100/90">
                {diagnostics.turnLimit > 0 && (
                  <li>
                    <strong>{diagnostics.turnLimit}</strong>{" "}
                    {diagnostics.turnLimit === 1
                      ? "execução registrada encerrou ainda pedindo ferramentas"
                      : "execuções registradas encerraram ainda pedindo ferramentas"}{" "}
                    (<code className="font-mono">tool_use</code>), indicando que o limite de turnos
                    vigente na ocasião não bastou (configuração atual:{" "}
                    <strong>{settings.maxTurnsPerRun} turnos</strong>).
                    {hasPhaseOverrides &&
                      " Fases com limite próprio em “Por fase da passada” seguem o limite da fase, mostrado em cada linha abaixo."}
                  </li>
                )}
                {diagnostics.maxTokens > 0 && (
                  <li>
                    <strong>{diagnostics.maxTokens}</strong>{" "}
                    {diagnostics.maxTokens === 1
                      ? "execução registrada atingiu"
                      : "execuções registradas atingiram"}{" "}
                    <code className="font-mono">max_tokens</code> — quando o raciocínio compartilha
                    o teto por turno, a resposta pode ser interrompida antes do texto final
                    (configuração atual:{" "}
                    <strong>{settings.maxTokensPerTurn.toLocaleString("pt-BR")} tokens/turno</strong>{" "}
                    e esforço <strong>{settings.effort}</strong>).
                  </li>
                )}
                {diagnostics.turnLimit === 0 && diagnostics.nearTurnLimitCount > 0 && (
                  <li>
                    <strong>{diagnostics.nearTurnLimitCount}</strong>{" "}
                    {diagnostics.nearTurnLimitCount === 1 ? "execução chegou" : "execuções chegaram"}{" "}
                    a 85%+ do limite atual de turnos (pico de {diagnostics.maxTurnsObserved} /{" "}
                    {settings.maxTurnsPerRun}).
                  </li>
                )}
                {diagnostics.maxTokens === 0 && diagnostics.nearTokenLimitCount > 0 && (
                  <li>
                    <strong>{diagnostics.nearTokenLimitCount}</strong>{" "}
                    {diagnostics.nearTokenLimitCount === 1 ? "execução chegou" : "execuções chegaram"}{" "}
                    a 90%+ do limite atual de tokens por turno (pico de{" "}
                    {formatTokens(diagnostics.maxOutputTokensObserved)} /{" "}
                    {formatTokens(settings.maxTokensPerTurn)}).
                  </li>
                )}
                {(diagnostics.error > 0 || diagnostics.stalled > 0) && (
                  <li>
                    Há <strong>{diagnostics.error}</strong> erro(s) e{" "}
                    <strong>{diagnostics.stalled}</strong> execução(ões) travada(s). Clique em{" "}
                    <strong>Inspecionar</strong> na linha abaixo para ver o erro exato no turno em
                    que parou.
                  </li>
                )}
              </ul>
            </div>

            {canWrite && onSuggestLimits && (
              <div className="flex flex-wrap items-center gap-2">
                {diagnostics.turnLimit > 0 && recommendedTurns > settings.maxTurnsPerRun && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => onSuggestLimits({ maxTurnsPerRun: recommendedTurns })}
                  >
                    Sugerir {recommendedTurns} turnos no rascunho
                  </Button>
                )}
                {diagnostics.maxTokens > 0 && recommendedTokens > settings.maxTokensPerTurn && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => onSuggestLimits({ maxTokensPerTurn: recommendedTokens })}
                  >
                    Sugerir {recommendedTokens.toLocaleString("pt-BR")} tokens/turno
                  </Button>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Runs table with filter pills */}
      <Card>
        <CardHeader className="gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="text-base">Execuções recentes ({data.month})</CardTitle>
              <CardDescription>
                Exibindo {visibleRuns.length} de {recentRuns.length} execuções. Clique em uma linha
                para abrir todos os turnos gravados pelo proxy.
              </CardDescription>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {filterChips.map((chip) => {
                if (chip.id !== "all" && chip.id !== "issues" && chip.count === 0) return null;
                const active = filter === chip.id;
                return (
                  <button
                    key={chip.id}
                    type="button"
                    onClick={() => setFilter(chip.id)}
                    className={cn(
                      "rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors",
                      active
                        ? "border-primary bg-primary text-primary-foreground"
                        : "border-border bg-background text-muted-foreground hover:bg-muted hover:text-foreground",
                    )}
                  >
                    {chip.label} ({chip.count})
                  </button>
                );
              })}
            </div>
          </div>
        </CardHeader>
        <CardContent>
          {visibleRuns.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">
              {recentRuns.length === 0
                ? "Nenhuma execução registrada neste mês."
                : "Nenhuma execução corresponde ao filtro selecionado."}
            </p>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Início (BRT)</TableHead>
                    <TableHead>Usuário / Takeoff</TableHead>
                    <TableHead>Diagnóstico</TableHead>
                    <TableHead className="text-right">Turnos</TableHead>
                    <TableHead>Último turno</TableHead>
                    <TableHead className="text-right">Custo</TableHead>
                    <TableHead className="text-right">Revisão</TableHead>
                    <TableHead className="text-right">Detalhes</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {visibleRuns.map((run) => {
                    const meta = TAKEOFF_AGENT_DIAGNOSTIC_META[run.diagnostic];
                    const badgeProps = diagnosticBadgeProps(run.diagnostic);
                    const modelLabel = findTakeoffAgentModel(run.model)?.label ?? run.model;
                    // each run against its own limit: a phase of the pass may have its own
                    const nearTurns = run.turns >= Math.ceil(run.maxTurnsPerRun * 0.85);
                    const nearTokens =
                      run.lastOutputTokens !== null &&
                      run.lastOutputTokens >= Math.ceil(settings.maxTokensPerTurn * 0.9);
                    const inlineError = run.errorMessage ?? run.lastCallError;
                    // a phase of the pass, or a run of its own (the lessons of a review)
                    const kindLabel = takeoffAgentRunKindLabel(run);
                    const stopLabel = run.lastStopReason
                      ? (STOP_REASON_LABELS[run.lastStopReason] ?? run.lastStopReason)
                      : "—";

                    return (
                      <TableRow
                        key={run.id}
                        onClick={() => setSelectedRunId(run.id)}
                        className="cursor-pointer"
                      >
                        <TableCell className="whitespace-nowrap font-mono text-xs">
                          <div>{formatDateTimeBrt(run.startedAt)}</div>
                          <div className="text-[10px] text-muted-foreground">
                            {formatRunDuration(run.startedAt, run.endedAt)}
                          </div>
                        </TableCell>
                        <TableCell className="max-w-52">
                          <div className="truncate font-medium" title={run.takeoffName ?? undefined}>
                            {run.takeoffName ?? "Sem nome"}
                          </div>
                          <div className="truncate text-[11px] text-muted-foreground">
                            {run.userName} · {modelLabel} ({run.effort})
                            {kindLabel ? ` · ${kindLabel}` : ""}
                          </div>
                        </TableCell>
                        <TableCell className="max-w-60 space-y-1">
                          <Badge
                            variant={badgeProps.variant}
                            className={badgeProps.className}
                            title={meta.explanation}
                          >
                            {meta.shortLabel}
                          </Badge>
                          {inlineError && (
                            <p
                              className="truncate font-mono text-[10px] text-destructive"
                              title={inlineError}
                            >
                              {inlineError}
                            </p>
                          )}
                        </TableCell>
                        <TableCell
                          className={cn(
                            "whitespace-nowrap text-right font-mono text-xs",
                            nearTurns && "font-semibold text-amber-600",
                          )}
                        >
                          {run.turns}
                          <span className="text-[10px] text-muted-foreground">
                            /{run.maxTurnsPerRun}
                          </span>
                        </TableCell>
                        <TableCell className="max-w-56 space-y-1">
                          <div className="flex flex-wrap items-center gap-1 text-[11px]">
                            <span className="truncate text-foreground" title={stopLabel}>
                              {stopLabel}
                            </span>
                            {run.lastOutputTokens !== null && (
                              <span
                                className={cn(
                                  "font-mono text-[10px] text-muted-foreground",
                                  nearTokens && "font-semibold text-amber-600",
                                )}
                              >
                                ({formatTokens(run.lastOutputTokens)} tok)
                              </span>
                            )}
                          </div>
                          {run.lastToolsCalled.length > 0 && (
                            <div className="flex flex-wrap gap-1">
                              {run.lastToolsCalled.slice(0, 3).map((tool) => (
                                <span
                                  key={tool}
                                  className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground"
                                >
                                  {tool}
                                </span>
                              ))}
                              {run.lastToolsCalled.length > 3 && (
                                <span className="text-[10px] text-muted-foreground">
                                  +{run.lastToolsCalled.length - 3}
                                </span>
                              )}
                            </div>
                          )}
                        </TableCell>
                        <TableCell className="whitespace-nowrap text-right font-mono text-xs">
                          {formatUsdFromMicroUsd(run.costMicroUsd)}
                        </TableCell>
                        <TableCell className="whitespace-nowrap text-right font-mono text-xs text-muted-foreground">
                          {run.reviewStats
                            ? `${run.reviewStats.accepted}/${run.reviewStats.edited}/${run.reviewStats.rejected}`
                            : "—"}
                        </TableCell>
                        <TableCell className="text-right">
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedRunId(run.id);
                            }}
                          >
                            <Eye className="size-3.5" />
                            Inspecionar
                          </Button>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      <AiRunInspectorSheet
        runId={selectedRunId}
        now={now}
        onClose={() => setSelectedRunId(null)}
      />
    </div>
  );
}
