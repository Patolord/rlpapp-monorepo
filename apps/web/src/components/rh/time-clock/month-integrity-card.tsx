import { api } from "@rlpapp/backend/convex/_generated/api";
import { PUNCH_ROLE_LABEL } from "@rlpapp/shared/rh/pontoDay";
import { PUNCH_FLAG_DESCRIPTIONS, PUNCH_FLAG_LABELS } from "@rlpapp/shared/rh/punchFlags";
import { OFFLINE_CLOCK_STATUS_LABELS } from "@rlpapp/shared/rh/clockSync";
import type { FunctionReturnType } from "convex/server";
import { useConvex, useQuery } from "convex/react";
import { Copy, ShieldAlert, ShieldCheck } from "lucide-react";
import { Component, useState, type ReactNode } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { getErrorMessage } from "@/lib/errors";
import { formatDateKeyShort } from "@/lib/rh/time-clock";

type MonthIntegrity = FunctionReturnType<typeof api.timeClock.getMonthIntegrity>;
type Signal = MonthIntegrity["signals"][number];
type ChainIssue = FunctionReturnType<typeof api.timeClock.verifyPunchChain>["issues"][number];

type ChainResult = {
  checked: number;
  legacy: number;
  /** Marcações com o hash do AFD ainda em cálculo (migração). */
  afdPending: number;
  /** NSR usados por eventos do REP (não são marcações). */
  events: number;
  issues: ChainIssue[];
  /** Última marcação conferida: o resultado vale para a cadeia até ela. */
  lastNsr: number | null;
  lastHash: string | null;
};

function percent(share: number): string {
  return `${Math.round(share * 100)}%`;
}

function signalText(signal: Signal): string {
  const names = signal.personNames.join(", ");
  const role = signal.role ? PUNCH_ROLE_LABEL[signal.role].toLowerCase() : "";
  switch (signal.kind) {
    case "informed_share":
      return `${names}: ${signal.count} horários informados no mês (${percent(signal.share ?? 0)} do que conta).`;
    case "same_time_person":
      return `${names}: ${role} informada às ${signal.timeLabel} em ${signal.count} dias (${signal.dates.map(formatDateKeyShort).join(", ")}).`;
    case "same_time_bulk":
      return `RH incluiu ${role} às ${signal.timeLabel} para ${signal.count} pessoas em ${formatDateKeyShort(signal.dates[0]!)}: ${names}.`;
  }
}

const CHAIN_ISSUE_LABEL: Record<ChainIssue["kind"], string> = {
  gap: "NSR faltando (marcação ou evento apagado)",
  hash_mismatch: "Marcação alterada (hash não confere)",
  time_mismatch: "Data ou hora diferente do instante registrado",
  broken_link: "Elo quebrado com a marcação anterior",
  duplicate_nsr: "NSR repetido",
  afd_hash_mismatch: "Hash do comprovante (AFD) não confere",
};

function chainIssueText(issue: ChainIssue): string {
  const nsr =
    issue.kind === "gap" && issue.toNsr !== null && issue.toNsr !== issue.nsr
      ? `NSR ${issue.nsr} a ${issue.toNsr}`
      : `NSR ${issue.nsr}`;
  const who =
    issue.personName && issue.date
      ? ` · ${issue.personName}, ${formatDateKeyShort(issue.date)} ${issue.timeLabel ?? ""}`
      : "";
  return `${CHAIN_ISSUE_LABEL[issue.kind]}: ${nsr}${who}`;
}

/** Confere a cadeia inteira, em lotes, a partir do NSR 1. */
function useChainCheck() {
  const convex = useConvex();
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<ChainResult | null>(null);

  async function run() {
    setRunning(true);
    setResult(null);
    try {
      const total: ChainResult = {
        checked: 0,
        legacy: 0,
        afdPending: 0,
        events: 0,
        issues: [],
        lastNsr: null,
        lastHash: null,
      };
      let fromNsr: number | null = 1;
      while (fromNsr !== null) {
        const batch: FunctionReturnType<typeof api.timeClock.verifyPunchChain> = await convex.query(
          api.timeClock.verifyPunchChain,
          { fromNsr, limit: 1000 }
        );
        total.checked += batch.checked;
        total.legacy += batch.legacy;
        total.afdPending += batch.afdPending;
        total.events += batch.events;
        total.issues.push(...batch.issues);
        if (batch.lastNsr !== null) {
          total.lastNsr = batch.lastNsr;
          total.lastHash = batch.lastHash;
        }
        fromNsr = batch.nextNsr;
      }
      setResult(total);
    } catch (error) {
      toast.error(getErrorMessage(error, "Não foi possível conferir a cadeia"));
    } finally {
      setRunning(false);
    }
  }

  return { running, result, run };
}

/**
 * Integridade do mês: selo da cadeia de hashes, conferência da cadeia,
 * marcações com alerta e sinais de horários informados demais ou repetidos.
 */
export function MonthIntegrityCard({ year, month }: { year: number; month: number }) {
  return (
    <IntegrityErrorBoundary key={year * 100 + month}>
      <MonthIntegrityContent year={year} month={month} />
    </IntegrityErrorBoundary>
  );
}

/** Uma recusa da conferência (mês grande demais, por exemplo) fica só neste
 * cartão; o resto da visão mensal continua de pé. */
class IntegrityErrorBoundary extends Component<{ children: ReactNode }, { error: unknown }> {
  state: { error: unknown } = { error: undefined };

  static getDerivedStateFromError(error: unknown) {
    return { error: error ?? new Error() };
  }

  render() {
    if (this.state.error === undefined) return this.props.children;
    return (
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Integridade e horários informados</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-sm text-destructive">
            {getErrorMessage(this.state.error, "Não foi possível conferir a integridade do mês.")}
          </p>
        </CardContent>
      </Card>
    );
  }
}

function MonthIntegrityContent({ year, month }: { year: number; month: number }) {
  const data = useQuery(api.timeClock.getMonthIntegrity, { year, month });
  const chain = useChainCheck();
  // A cadeia mudou depois da conferência (marcação nova ou apagada): o
  // resultado vale só para a cadeia de antes.
  const chainStale =
    chain.result !== null &&
    data !== undefined &&
    (chain.result.lastNsr !== (data.chainHead?.nsr ?? null) ||
      chain.result.lastHash !== (data.chainHead?.hash ?? null));

  async function copySeal() {
    if (!data?.chainHead) return;
    const text = `Selo do ponto RLP · NSR ${data.chainHead.nsr} · ${data.chainHead.hash}`;
    try {
      await navigator.clipboard.writeText(text);
      toast.success("Selo copiado.");
    } catch {
      toast.error("Não foi possível copiar. Selecione o texto e copie à mão.");
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Integridade e horários informados</CardTitle>
      </CardHeader>
      <CardContent className="space-y-5">
        {data === undefined ? (
          <p className="text-muted-foreground">Carregando...</p>
        ) : (
          <>
            <section className="space-y-2">
              <h3 className="text-sm font-medium">Selo da cadeia de marcações</h3>
              {data.chainHead ? (
                <>
                  <div className="flex flex-wrap items-center gap-2">
                    <code className="rounded bg-muted px-2 py-1 text-xs break-all">
                      NSR {data.chainHead.nsr} · {data.chainHead.hash}
                    </code>
                    <Button variant="outline" size="sm" onClick={() => void copySeal()}>
                      <Copy />
                      Copiar
                    </Button>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Cada marcação guarda o hash da anterior. Ao fechar o mês, envie este selo ao
                    contador (por e-mail): ele prova que nenhuma marcação até aqui foi alterada ou
                    apagada depois.
                  </p>
                </>
              ) : (
                <p className="text-sm text-muted-foreground">Nenhuma marcação registrada ainda.</p>
              )}
              <div className="flex flex-wrap items-center gap-3">
                <Button variant="outline" size="sm" onClick={() => void chain.run()} disabled={chain.running}>
                  <ShieldCheck />
                  {chain.running ? "Conferindo..." : "Conferir cadeia"}
                </Button>
                {chain.result && chainStale && chain.result.issues.length === 0 ? (
                  <span className="text-sm text-muted-foreground">
                    A cadeia mudou depois da última conferência
                    {chain.result.lastNsr !== null ? ` (até o NSR ${chain.result.lastNsr})` : ""}.
                    Confira de novo.
                  </span>
                ) : chain.result ? (
                  chain.result.issues.length === 0 ? (
                    <span className="text-sm text-emerald-700">
                      {chain.result.checked} marcações conferidas, nenhum problema
                      {chain.result.legacy > 0
                        ? ` (${chain.result.legacy} antigas, de antes da cadeia)`
                        : ""}
                      {chain.result.events > 0 ? `; ${chain.result.events} eventos do REP` : ""}
                      {chain.result.afdPending > 0
                        ? `; ${chain.result.afdPending} com o hash do comprovante ainda em cálculo.`
                        : "."}
                    </span>
                  ) : (
                    <span className="text-sm text-destructive">
                      {chain.result.issues.length} problema(s) em {chain.result.checked} marcações
                      {chainStale ? " (a cadeia mudou depois: confira de novo)." : "."}
                    </span>
                  )
                ) : null}
              </div>
              {chain.result && chain.result.issues.length > 0 ? (
                <ul className="space-y-1 text-sm text-destructive">
                  {chain.result.issues.slice(0, 50).map((issue) => (
                    <li key={`${issue.kind}-${issue.nsr}`}>{chainIssueText(issue)}</li>
                  ))}
                </ul>
              ) : null}
            </section>

            <section className="space-y-2">
              <h3 className="text-sm font-medium">Marcações do mês</h3>
              <p className="text-sm text-muted-foreground">
                {data.punchCount} registradas · {data.informedCount} horários informados
                {data.punchCount + data.informedCount > 0
                  ? ` (${percent(data.informedCount / (data.punchCount + data.informedCount))})`
                  : ""}{" "}
                · {data.flaggedCount} com alerta
              </p>
              {data.offlineClock.total > 0 ? (
                <p className="text-sm text-muted-foreground">
                  {data.offlineClock.total} sem internet: {data.offlineClock.ok} com o relógio do
                  aparelho conferido
                  {data.offlineClock.skewed > 0 ? ` · ${data.offlineClock.skewed} com o relógio divergente` : ""}
                  {data.offlineClock.changed > 0 ? ` · ${data.offlineClock.changed} com o relógio mexido` : ""}
                  {data.offlineClock.unverified > 0
                    ? ` · ${data.offlineClock.unverified} sem conferência (versão antiga do app ou sem referência)`
                    : ""}
                  . A hora dessas marcações é a do aparelho; a estimada aparece no dia da pessoa.
                </p>
              ) : null}
              {data.signals.length > 0 ? (
                <div className="space-y-2 rounded-md border border-amber-300 bg-amber-50 p-3 dark:border-amber-900 dark:bg-amber-950/30">
                  <div className="flex items-center gap-2 text-sm font-medium">
                    <ShieldAlert className="size-4 text-amber-600" />
                    Sinais de ponto britânico
                  </div>
                  <ul className="list-disc space-y-1 pl-5 text-sm">
                    {data.signals.map((signal, index) => (
                      <li key={`${signal.kind}-${index}`}>{signalText(signal)}</li>
                    ))}
                  </ul>
                  <p className="text-xs text-muted-foreground">
                    Horário informado é a prova mais fraca do ponto, e cartão com horários
                    uniformes é desconsiderado na Justiça do Trabalho (TST, Súmula 338, III).
                    Prefira que a pessoa marque no app, mesmo atrasado.
                  </p>
                </div>
              ) : null}
            </section>

            {data.people.length > 0 ? (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Pessoa</TableHead>
                    <TableHead className="text-right">Marcações</TableHead>
                    <TableHead className="text-right">Informados</TableHead>
                    <TableHead>Alertas</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.people.map((person) => (
                    <TableRow key={person.userId}>
                      <TableCell className="font-medium">{person.personName}</TableCell>
                      <TableCell className="text-right tabular-nums">{person.punches}</TableCell>
                      <TableCell className="text-right tabular-nums">
                        {person.informed}
                        {person.informed > 0 ? (
                          <span className="ml-1 text-xs text-muted-foreground">
                            ({percent(person.informedShare)})
                          </span>
                        ) : null}
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-wrap gap-1">
                          {person.flags.map((item) => (
                            <Badge
                              key={item.flag}
                              variant="warning"
                              title={PUNCH_FLAG_DESCRIPTIONS[item.flag]}
                            >
                              {PUNCH_FLAG_LABELS[item.flag]} × {item.count}
                            </Badge>
                          ))}
                          {person.clockUnverified > 0 ? (
                            <Badge
                              variant="muted"
                              title="Marcações sem internet em que o relógio do aparelho não pôde ser conferido."
                            >
                              {OFFLINE_CLOCK_STATUS_LABELS.unverified} × {person.clockUnverified}
                            </Badge>
                          ) : null}
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            ) : null}
          </>
        )}
      </CardContent>
    </Card>
  );
}
