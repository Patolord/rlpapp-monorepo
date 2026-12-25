import { api } from "@rlpapp/backend/convex/_generated/api";
import { formatCurrency } from "@rlpapp/shared";
import { BALANCE_STALE_DAYS, cashDayLabel } from "@rlpapp/shared/financeiro/cashflow";
import { EmptyState, LoadingState, MetricCard, MetricStrip } from "@rlpapp/ui/web";
import { useQuery } from "convex/react";
import { Plus, SlidersHorizontal, Wallet } from "lucide-react";
import { useState } from "react";

import { DashboardCardTitle, cardCls } from "@/components/dashboard/dashboard-card";
import { Button } from "@/components/ui/button";
import { useCan } from "@/hooks/use-can";
import { useNowEvery } from "@/hooks/use-now-every";
import { todayDateKey } from "@/lib/rh/time-clock";

import { BalanceDialog } from "./balance-dialog";
import type { CashEntry, CashForecast, PaymentSource } from "./cash";
import { CashChart } from "./cash-chart";
import { CashEntries } from "./cash-entries";
import { CashReview } from "./cash-review";
import { CashSettingsDialog } from "./cash-settings-dialog";
import { CashWeeks } from "./cash-weeks";
import { EntryDialog } from "./entry-dialog";
import { PlanDialog } from "./plan-dialog";
import { TightWeekBanner } from "./tight-week-banner";

const GAP_LABELS: Record<CashForecast["gaps"][number], string> = {
  minimum: "o caixa mínimo",
  charges: "os encargos da folha",
  tax: "o imposto sobre o faturamento",
  payroll: "a folha de pagamento (nenhum mês aberto no RH)",
  truncated: "parte dos registros mais antigos",
};

type OpenDialog =
  | { type: "balance" }
  | { type: "settings" }
  | { type: "entry"; entry?: CashEntry }
  | { type: "plan"; source: PaymentSource };

const CLOCK_MS = 60_000;

/** Caixa: o saldo de hoje até 90 dias, a primeira semana apertada e o que falta conferir. */
export function CashPage() {
  const today = todayDateKey(new Date(useNowEvery(CLOCK_MS)));
  const forecast = useQuery(api.cashflow.forecast, { today });
  const entries = useQuery(api.cashflow.listEntries, {});
  const canWrite = useCan("caixa.write");
  const [dialog, setDialog] = useState<OpenDialog | null>(null);

  if (!forecast || !entries) return <LoadingState />;

  const { balance, weeks, movements, review, reviewCount, gaps, settings } = forecast;
  const sum = (direction: "in" | "out") =>
    movements
      .filter(
        (movement) =>
          movement.direction === direction &&
          movement.certainty !== "expected" &&
          movement.day >= today
      )
      .reduce((total, movement) => total + movement.amountCents, 0);
  const lowest = weeks.reduce((low, week) => (week.lowCents < low.lowCents ? week : low));
  const openPlan = (source: PaymentSource) => setDialog({ type: "plan", source });
  const openEntry = (entryId: string) => {
    const entry = entries.find((candidate) => candidate._id === entryId);
    if (entry) setDialog({ type: "entry", entry });
  };

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 basis-80">
          <h1 className="text-2xl font-bold">Caixa</h1>
          <p className="text-sm text-muted-foreground">
            O que entra e o que sai nos próximos 90 dias, das medições, compras, empreiteiros e
            folha.
          </p>
        </div>
        {canWrite ? (
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => setDialog({ type: "settings" })}>
              <SlidersHorizontal />
              Ajustes
            </Button>
            <Button variant="outline" onClick={() => setDialog({ type: "entry" })}>
              <Plus />
              Lançamento
            </Button>
            <Button onClick={() => setDialog({ type: "balance" })}>Atualizar saldo</Button>
          </div>
        ) : null}
      </div>

      {balance ? (
        <>
          <TightWeekBanner forecast={forecast} />
          <MetricStrip className="grid-cols-1 sm:grid-cols-2 xl:grid-cols-4">
            <MetricCard
              title="Saldo de partida"
              value={formatCurrency(forecast.openingCents)}
              delta={balance.stale ? "Atualize" : undefined}
              sentiment="negative"
              context={
                balance.stale
                  ? `informado há mais de ${BALANCE_STALE_DAYS} dias, em ${cashDayLabel(balance.day)}`
                  : `informado em ${cashDayLabel(balance.day)}`
              }
            />
            <MetricCard
              title="Menor saldo"
              value={formatCurrency(lowest.lowCents)}
              context={`em ${cashDayLabel(lowest.lowDay)}, sem as medições previstas`}
            />
            <MetricCard title="A receber" value={formatCurrency(sum("in"))} context="em 90 dias" />
            <MetricCard title="A pagar" value={formatCurrency(sum("out"))} context="em 90 dias" />
          </MetricStrip>
          <section className={`${cardCls} p-6`}>
            <DashboardCardTitle title="Saldo dia a dia" />
            <div className="mt-4">
              <CashChart points={forecast.points} minimumCents={settings.minimumCents ?? 0} />
            </div>
          </section>
        </>
      ) : (
        <div className="rounded-xl border bg-card">
          <EmptyState
            icon={<Wallet />}
            title="Informe o saldo de hoje"
            description="Com o saldo do banco, a previsão mostra em que semana o dinheiro aperta."
            action={
              canWrite ? (
                <Button onClick={() => setDialog({ type: "balance" })}>Informar saldo</Button>
              ) : undefined
            }
          />
        </div>
      )}

      {gaps.length > 0 ? (
        <p className="text-sm text-slate-600">
          A conta ainda está sem{" "}
          {new Intl.ListFormat("pt-BR").format(gaps.map((gap) => GAP_LABELS[gap]))}.{" "}
          {canWrite ? (
            <button
              type="button"
              className="font-medium text-primary hover:underline"
              onClick={() => setDialog({ type: "settings" })}
            >
              Completar os ajustes
            </button>
          ) : null}
        </p>
      ) : null}

      <section className={`${cardCls} p-6`}>
        <DashboardCardTitle title="Semana a semana" />
        <div className="mt-3">
          <CashWeeks
            weeks={weeks}
            movements={movements}
            hasBalance={balance !== null}
            canWrite={canWrite}
            onPlan={openPlan}
            onEntry={openEntry}
          />
        </div>
      </section>

      {reviewCount > 0 ? (
        <section className={`${cardCls} p-6`}>
          <DashboardCardTitle title="Fora da conta, para conferir" />
          <div className="mt-4">
            <CashReview
              items={review}
              count={reviewCount}
              canWrite={canWrite}
              hasBalance={balance !== null}
              onPlan={openPlan}
              onEntry={openEntry}
            />
          </div>
        </section>
      ) : null}

      <section className={`${cardCls} p-6`}>
        <DashboardCardTitle title="Contas lançadas à mão" />
        <CashEntries
          entries={entries}
          canWrite={canWrite}
          onEdit={(entry) => setDialog({ type: "entry", entry })}
        />
      </section>

      {dialog?.type === "balance" ? (
        <BalanceDialog today={today} onClose={() => setDialog(null)} />
      ) : dialog?.type === "settings" ? (
        <CashSettingsDialog settings={settings} onClose={() => setDialog(null)} />
      ) : dialog?.type === "entry" ? (
        <EntryDialog entry={dialog.entry} today={today} onClose={() => setDialog(null)} />
      ) : dialog?.type === "plan" ? (
        <PlanDialog
          source={dialog.source}
          balance={balance}
          today={today}
          onClose={() => setDialog(null)}
        />
      ) : null}
    </div>
  );
}
