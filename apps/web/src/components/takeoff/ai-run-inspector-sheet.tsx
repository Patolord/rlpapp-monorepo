import { api } from "@rlpapp/backend/convex/_generated/api";
import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";
import {
  STOP_REASON_LABELS,
  TAKEOFF_AGENT_DIAGNOSTIC_META,
  type TakeoffAgentDiagnosticCode,
} from "@rlpapp/shared/takeoff/agentDiagnostics";
import {
  findTakeoffAgentModel,
  formatUsdFromMicroUsd,
  TAKEOFF_AGENT_EFFORT_LABELS,
} from "@rlpapp/shared/takeoff/agentModels";
import { takeoffAgentRunKindLabel } from "@rlpapp/shared/takeoff/agentRunPurpose";
import { useQuery } from "convex/react";
import { AlertTriangle, CheckCircle2, Clock, Cpu, ImageIcon, Layers, XCircle } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { cn } from "@/lib/utils";

import { AiRunPassPlan, hasPassPlanHistory } from "./ai-run-pass-plan";

function formatDateTimeBrt(ts: number): string {
  return new Intl.DateTimeFormat("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    timeZone: "America/Sao_Paulo",
  }).format(new Date(ts));
}

export function formatDurationMs(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return "—";
  if (ms < 1000) return `${Math.round(ms)} ms`;
  const sec = ms / 1000;
  if (Math.round(sec * 10) < 600) return `${sec.toFixed(1).replace(".", ",")} s`;
  const totalSeconds = Math.round(sec);
  const mins = Math.floor(totalSeconds / 60);
  const rem = totalSeconds % 60;
  return `${mins}m ${String(rem).padStart(2, "0")}s`;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(2).replace(".", ",")} MB`;
  }
  if (bytes >= 1024) {
    return `${Math.round(bytes / 1024)} KB`;
  }
  return `${bytes} B`;
}

function formatTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2).replace(".", ",")}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1).replace(".", ",")}k`;
  return String(n);
}

function diagnosticBannerTone(code: TakeoffAgentDiagnosticCode): string {
  const severity = TAKEOFF_AGENT_DIAGNOSTIC_META[code].severity;
  if (severity === "error") return "border-destructive/40 bg-destructive/10 text-destructive";
  if (severity === "warning") {
    return "border-amber-500/40 bg-amber-500/10 text-amber-900 dark:text-amber-200";
  }
  if (severity === "ok") {
    return "border-emerald-500/35 bg-emerald-500/10 text-emerald-900 dark:text-emerald-200";
  }
  return "border-border bg-muted/50 text-foreground";
}

function DiagnosticIcon({ code }: { code: TakeoffAgentDiagnosticCode }) {
  const severity = TAKEOFF_AGENT_DIAGNOSTIC_META[code].severity;
  if (severity === "error") return <XCircle className="mt-0.5 size-4 shrink-0" />;
  if (severity === "warning") return <AlertTriangle className="mt-0.5 size-4 shrink-0" />;
  if (severity === "ok") return <CheckCircle2 className="mt-0.5 size-4 shrink-0" />;
  return <Clock className="mt-0.5 size-4 shrink-0" />;
}

function stopReasonBadgeVariant(
  stopReason: string | null,
  status: "ok" | "aborted" | "error",
): "default" | "secondary" | "destructive" | "outline" {
  if (
    status === "error" ||
    stopReason === "refusal" ||
    stopReason === "model_context_window_exceeded" ||
    stopReason === "max_tokens"
  ) {
    return "destructive";
  }
  if (stopReason === "end_turn" || stopReason === "stop_sequence") return "default";
  if (stopReason === "tool_use") return "secondary";
  return "outline";
}

export function AiRunInspectorSheet({
  runId,
  now,
  onClose,
}: {
  runId: Id<"takeoffAgentRuns"> | null;
  now: number;
  onClose: () => void;
}) {
  const detail = useQuery(api.takeoffAgent.getRunDetail, runId ? { runId, now } : "skip");
  // a phase of the pass, or a run of its own (the lessons of a review)
  const runKind = detail ? takeoffAgentRunKindLabel(detail.run) : null;

  return (
    <Sheet open={runId !== null} onOpenChange={(open) => !open && onClose()}>
      <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-3xl">
        <SheetHeader className="border-b pb-4">
          <SheetTitle className="pr-8">
            {detail ? (detail.run.takeoffName ?? "Execução sem nome") : "Inspecionando execução"}
          </SheetTitle>
          <SheetDescription>
            {detail ? (
              <>
                {detail.run.userName} ·{" "}
                {runKind ? `${runKind} · ` : ""}
                {findTakeoffAgentModel(detail.run.model)?.label ?? detail.run.model} · Esforço{" "}
                {TAKEOFF_AGENT_EFFORT_LABELS[detail.run.effort]} · Início{" "}
                {formatDateTimeBrt(detail.run.startedAt)} (BRT)
              </>
            ) : (
              "Carregando histórico de turnos registrados pelo proxy…"
            )}
          </SheetDescription>
        </SheetHeader>

        {!detail ? (
          <div className="space-y-4 p-4">
            <Skeleton className="h-24 w-full rounded-lg" />
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <Skeleton className="h-16 w-full rounded-lg" />
              <Skeleton className="h-16 w-full rounded-lg" />
              <Skeleton className="h-16 w-full rounded-lg" />
              <Skeleton className="h-16 w-full rounded-lg" />
            </div>
            <Skeleton className="h-64 w-full rounded-lg" />
          </div>
        ) : (
          <div className="space-y-5 p-4">
            {/* Diagnosis callout */}
            <div
              className={cn(
                "flex items-start gap-2.5 rounded-lg border p-3.5 text-xs",
                diagnosticBannerTone(detail.run.diagnostic),
              )}
            >
              <DiagnosticIcon code={detail.run.diagnostic} />
              <div className="min-w-0 space-y-1">
                <p className="font-semibold">
                  {TAKEOFF_AGENT_DIAGNOSTIC_META[detail.run.diagnostic].label}
                </p>
                <p className="opacity-90">
                  {TAKEOFF_AGENT_DIAGNOSTIC_META[detail.run.diagnostic].explanation}
                </p>
                <p className="opacity-80">
                  <span className="font-medium">O que fazer: </span>
                  {TAKEOFF_AGENT_DIAGNOSTIC_META[detail.run.diagnostic].recommendation}
                </p>
                {(detail.run.errorMessage || detail.run.lastCallError) && (
                  <p className="mt-1.5 break-words rounded bg-background/70 px-2 py-1 font-mono text-[11px] text-destructive">
                    {detail.run.errorMessage ?? detail.run.lastCallError}
                  </p>
                )}
              </div>
            </div>

            {/* Limit & telemetry summary */}
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-lg border bg-card p-3">
                <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                  <Layers className="size-3.5" /> Turnos (vs. teto atual)
                </div>
                <p
                  className={cn(
                    "mt-1 font-mono text-base font-semibold",
                    detail.run.turns >= detail.settings.maxTurnsPerRun && "text-amber-600",
                  )}
                  title="Comparado ao limite atual configurado (não ao limite histórico da execução)"
                >
                  {detail.run.turns} / {detail.settings.maxTurnsPerRun}
                </p>
                <p className="text-[10px] text-muted-foreground">
                  {detail.metrics.errorTurns > 0
                    ? `${detail.metrics.errorTurns} turno(s) com erro`
                    : "Sem turnos com erro"}{" "}
                  · limite atual{detail.run.passPhase ? " da fase" : ""}
                </p>
              </div>

              <div className="rounded-lg border bg-card p-3">
                <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                  <Cpu className="size-3.5" /> Pico saída/turno (vs. teto atual)
                </div>
                <p
                  className={cn(
                    "mt-1 font-mono text-base font-semibold",
                    detail.metrics.peakOutputTokens >= detail.settings.maxTokensPerTurn * 0.9 &&
                      "text-amber-600",
                  )}
                  title="Comparado ao limite atual de tokens por turno (não ao limite histórico da execução)"
                >
                  {formatTokens(detail.metrics.peakOutputTokens)} /{" "}
                  {formatTokens(detail.settings.maxTokensPerTurn)}
                </p>
                <p className="text-[10px] text-muted-foreground">
                  Total saída: {formatTokens(detail.run.outputTokens)} · limite atual
                </p>
              </div>

              <div className="rounded-lg border bg-card p-3">
                <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                  <ImageIcon className="size-3.5" /> Payload / Imgs
                </div>
                <p
                  className={cn(
                    "mt-1 font-mono text-base font-semibold",
                    detail.metrics.peakRequestBytes >= 8 * 1024 * 1024 && "text-amber-600",
                  )}
                >
                  {formatBytes(detail.metrics.peakRequestBytes)}
                </p>
                <p className="text-[10px] text-muted-foreground">
                  {detail.metrics.totalImages} imagens · teto proxy 10 MB
                </p>
              </div>

              <div className="rounded-lg border bg-card p-3">
                <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                  <Clock className="size-3.5" /> Tempo / Custo
                </div>
                <p className="mt-1 font-mono text-base font-semibold">
                  {formatUsdFromMicroUsd(detail.run.costMicroUsd)}
                </p>
                <p className="text-[10px] text-muted-foreground">
                  API: {formatDurationMs(detail.metrics.totalDurationMs)}
                </p>
              </div>
            </div>

            {hasPassPlanHistory(detail.passPlan) && <AiRunPassPlan plan={detail.passPlan} />}

            {/* Tool frequency */}
            {detail.metrics.toolCounts.length > 0 && (
              <div className="space-y-1.5">
                <h3 className="text-xs font-semibold text-foreground">
                  Ferramentas chamadas nesta execução
                </h3>
                <div className="flex flex-wrap gap-1.5">
                  {detail.metrics.toolCounts.map((t) => (
                    <Badge key={t.name} variant="outline" className="font-mono text-[11px]">
                      {t.name}
                      <span className="ml-1 text-muted-foreground">×{t.count}</span>
                    </Badge>
                  ))}
                </div>
              </div>
            )}

            {/* Turn-by-turn ledger */}
            <div className="space-y-2">
              <h3 className="text-xs font-semibold text-foreground">
                Turnos gravados pelo proxy ({detail.calls.length})
              </h3>
              {detail.calls.length === 0 ? (
                <p className="rounded-lg border border-dashed p-6 text-center text-xs text-muted-foreground">
                  Nenhum turno foi registrado para esta execução.
                </p>
              ) : (
                <div className="overflow-x-auto rounded-lg border">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="w-12">#</TableHead>
                        <TableHead>Stop / Status</TableHead>
                        <TableHead>Ferramentas</TableHead>
                        <TableHead className="text-right">Saída</TableHead>
                        <TableHead className="text-right">Entrada (Cache)</TableHead>
                        <TableHead className="text-right">Req / Imgs</TableHead>
                        <TableHead className="text-right">Tempo</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {detail.calls.map((c) => {
                        const nearTokenCap =
                          c.outputTokens >= detail.settings.maxTokensPerTurn * 0.9;
                        const stopLabel = c.stopReason
                          ? (STOP_REASON_LABELS[c.stopReason] ?? c.stopReason)
                          : c.status === "error"
                            ? "Erro"
                            : c.status === "aborted"
                              ? "Cancelado"
                              : "—";
                        return (
                          <TableRow
                            key={c.id}
                            className={cn(
                              c.status === "error" && "bg-destructive/5",
                              c.stopReason === "max_tokens" && "bg-amber-500/5",
                            )}
                          >
                            <TableCell className="font-mono text-xs font-medium">
                              {c.turn}
                            </TableCell>
                            <TableCell className="space-y-1">
                              <Badge
                                variant={stopReasonBadgeVariant(c.stopReason, c.status)}
                                className="whitespace-nowrap text-[10px]"
                              >
                                {stopLabel}
                              </Badge>
                              {c.errorMessage && (
                                <p className="max-w-60 break-words font-mono text-[10px] text-destructive">
                                  {c.errorMessage}
                                </p>
                              )}
                            </TableCell>
                            <TableCell>
                              {c.toolsCalled.length === 0 ? (
                                <span className="text-xs text-muted-foreground">—</span>
                              ) : (
                                <div className="flex max-w-52 flex-wrap gap-1">
                                  {c.toolsCalled.map((tool) => (
                                    <span
                                      key={tool}
                                      className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px]"
                                    >
                                      {tool}
                                    </span>
                                  ))}
                                </div>
                              )}
                            </TableCell>
                            <TableCell
                              className={cn(
                                "whitespace-nowrap text-right font-mono text-xs",
                                nearTokenCap && "font-semibold text-amber-600",
                              )}
                            >
                              {formatTokens(c.outputTokens)}
                            </TableCell>
                            <TableCell className="whitespace-nowrap text-right font-mono text-[11px] text-muted-foreground">
                              {formatTokens(c.inputTokens)}
                              {c.cacheReadTokens > 0 && (
                                <span className="ml-1 text-[10px] opacity-80">
                                  ({formatTokens(c.cacheReadTokens)})
                                </span>
                              )}
                            </TableCell>
                            <TableCell className="whitespace-nowrap text-right font-mono text-[11px] text-muted-foreground">
                              {formatBytes(c.requestBytes)}
                              {c.imageCount > 0 && ` · ${c.imageCount} img`}
                            </TableCell>
                            <TableCell className="whitespace-nowrap text-right font-mono text-[11px] text-muted-foreground">
                              {formatDurationMs(c.durationMs)}
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </div>
              )}
            </div>
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}
