import { api } from "@rlpapp/backend/convex/_generated/api";
import { cashDayLabel } from "@rlpapp/shared/financeiro/cashflow";
import { useQuery } from "convex/react";
import { useMemo } from "react";

import { AttentionCard, type AttentionItem } from "@/components/dashboard/attention-card";
import { DashboardHeader } from "@/components/dashboard/dashboard-header";
import { ProjectsCard } from "@/components/dashboard/projects-card";
import { WeeklySummaryCard } from "@/components/dashboard/weekly-summary-card";
import { Skeleton } from "@/components/ui/skeleton";
import { useCan } from "@/hooks/use-can";
import { usePackedQuery } from "@/hooks/use-packed-query";
import { useNowEvery } from "@/hooks/use-now-every";
import { formatCompactCurrency, sumMoney } from "@/lib/diretoria/money";
import { dayRange } from "@/lib/mapa/visits";
import { LIVE_LOCATION_CLOCK_MS } from "@/lib/rh/live-location";
import { todayDateKey } from "@/lib/rh/time-clock";
import { useDayNow } from "@/hooks/use-day-now";

import { KpiStrip, type Kpi } from "./kpi-strip";
import { MoneyCard } from "./money-card";
import { TeamNowCard } from "./team-now-card";

function noun(count: number, one: string, many: string): string {
  return count === 1 ? one : many;
}

function plural(count: number, one: string, many: string): string {
  return `${count} ${noun(count, one, many)}`;
}

/**
 * Página inicial da Diretoria: os números do dia, onde está cada pessoa, o
 * andamento das obras e o que espera uma decisão. Um ajuste individual pode
 * tirar uma permissão da diretoria: o bloco dela some, sem a consulta falhar.
 */
export function DirectorHome() {
  const now = useNowEvery(LIVE_LOCATION_CLOCK_MS);
  const today = todayDateKey(new Date(now));
  const dayNow = useDayNow(today);

  const canSeeObras = useCan("obras.read");
  const canSeeTeam = useCan("rh.ponto.read");
  const canSeeLive = useCan("rh.ponto.localizacao") && canSeeTeam;
  const canSeeMoney = useCan("medicoes.read");
  const canSeeOrders = useCan("ordens.read");
  const canSeePurchases = useCan("compras.read", "contratos.read");
  const canAuthorize = useCan("compras.autorizar");
  const canApproveMedicoes = useCan("medicoes.aprovar");
  const canSeeCash = useCan("caixa.read");

  const currentUser = useQuery(api.users.getCurrentUser);
  const overview = useQuery(
    api.dashboard.getDirectorOverview,
    canSeeObras ? { now: dayNow } : "skip"
  );
  const live = usePackedQuery(api.timeClock.getLiveStatus, canSeeTeam ? { date: today } : "skip");
  const liveLocations = useQuery(api.timeClockLocation.listLive, canSeeLive ? {} : "skip");
  const medicoes = usePackedQuery(api.medicoes.getOverview, canSeeMoney ? {} : "skip");
  const visits = usePackedQuery(api.serviceOrders.list, canSeeOrders ? dayRange(today) : "skip");
  const pendingOrders = usePackedQuery(api.serviceOrders.listPending, canSeeOrders ? {} : "skip");
  const purchases = useQuery(
    api.purchaseOrders.overview,
    canSeePurchases ? { now: dayNow } : "skip"
  );
  const tightWeek = useQuery(api.cashflow.alert, canSeeCash ? { today } : "skip");
  const money = useMemo(() => (medicoes ? sumMoney(medicoes) : undefined), [medicoes]);

  const kpis: Kpi[] = [];
  if (canSeeTeam) {
    const inService = live && live.summary.onSite + live.summary.lunch + live.summary.away;
    kpis.push({
      key: "team",
      label: "Equipe em serviço",
      value: inService === undefined ? null : String(inService),
      detail: live
        ? live.summary.absent > 0
          ? `${live.summary.absent} de ${live.summary.total} sem bater ponto`
          : `de ${plural(live.summary.total, "pessoa", "pessoas")} no ponto`
        : "",
      to: "/rh/ponto",
    });
  }
  if (canSeeObras) {
    const late = overview?.criticalPending.overdueProjects ?? 0;
    kpis.push({
      key: "obras",
      label: "Obras ativas",
      value: overview ? String(overview.kpis.activeProjects) : null,
      detail: !overview ? "" : late > 0 ? plural(late, "atrasada", "atrasadas") : "nenhuma atrasada",
      urgent: late > 0,
      to: "/engenharia/obras",
    });
  }
  if (canSeeOrders) {
    const orders = visits?.orders.filter((order) => order.status !== "canceled");
    const done = orders?.filter((order) => order.status === "completed").length ?? 0;
    kpis.push({
      key: "visits",
      label: "Visitas hoje",
      value: orders ? String(orders.length) : null,
      detail: !orders ? "" : orders.length === 0 ? "nenhuma marcada" : `manutenção, ${plural(done, "concluída", "concluídas")}`,
      to: "/engenharia/ordens-servico",
    });
  }
  if (canSeeMoney) {
    kpis.push({
      key: "money",
      label: "A receber",
      value: money ? formatCompactCurrency(money.toReceiveCents) : null,
      detail: "em medições aprovadas",
      to: "/engenharia/medicoes",
    });
  }

  const waiting: AttentionItem[] = [];
  if (tightWeek) {
    waiting.push({
      key: "cash",
      value: cashDayLabel(tightWeek.status === "short" ? tightWeek.lowDay : tightWeek.start),
      label:
        tightWeek.status === "short"
          ? "o caixa fica abaixo do mínimo"
          : "a semana só fecha com as medições previstas",
      urgent: tightWeek.status === "short",
      to: "/financeiro/caixa",
    });
  }
  if (purchases && canAuthorize && purchases.awaitingAuthorization > 0) {
    waiting.push({
      key: "authorize",
      value: String(purchases.awaitingAuthorization),
      label: `${noun(purchases.awaitingAuthorization, "ordem", "ordens")} de compra para autorizar`,
      to: "/compras/ordens",
      search: { fila: "awaiting_authorization" },
    });
  }
  if (money && canApproveMedicoes && money.awaitingApprovalCents > 0) {
    waiting.push({
      key: "medicoes",
      value: formatCompactCurrency(money.awaitingApprovalCents),
      label: "em medições para aprovar",
      to: "/engenharia/medicoes",
    });
  }
  if (overview && overview.criticalPending.overdueProjects > 0) {
    waiting.push({
      key: "late",
      value: String(overview.criticalPending.overdueProjects),
      label: `${noun(overview.criticalPending.overdueProjects, "obra", "obras")} com o prazo vencido`,
      urgent: true,
      to: "/engenharia/obras",
    });
  }
  if (purchases && purchases.overdueDeliveries > 0) {
    waiting.push({
      key: "deliveries",
      value: String(purchases.overdueDeliveries),
      label: noun(purchases.overdueDeliveries, "entrega de material atrasada", "entregas de material atrasadas"),
      urgent: true,
      to: "/compras/ordens",
      search: { fila: "overdue_delivery" },
    });
  }
  if (pendingOrders && pendingOrders.length > 0) {
    waiting.push({
      key: "orders",
      value: String(pendingOrders.length),
      label: `${noun(pendingOrders.length, "visita", "visitas")} de manutenção com pendência`,
      to: "/engenharia/ordens-servico",
    });
  }
  const waitingLoading =
    (canSeeObras && !overview) ||
    (canSeePurchases && !purchases) ||
    (canSeeOrders && !pendingOrders) ||
    (canSeeMoney && !medicoes) ||
    (canSeeCash && tightWeek === undefined);

  return (
    <div className="mx-auto max-w-[1400px] space-y-6">
      <DashboardHeader firstName={currentUser?.name?.split(" ")[0] ?? ""} now={now} />
      {kpis.length > 0 ? <KpiStrip kpis={kpis} /> : null}
      {canSeeTeam ? (
        <TeamNowCard live={live} liveLocations={canSeeLive ? liveLocations : null} now={now} />
      ) : null}
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
        {!canSeeObras ? null : overview ? (
          <ProjectsCard projects={overview.projects} now={now} />
        ) : (
          <Skeleton className="h-80 rounded-xl" />
        )}
        <AttentionCard title="Esperando você" items={waiting} loading={waitingLoading} />
      </div>
      <div className="grid items-start gap-6 lg:grid-cols-2">
        {canSeeMoney ? <MoneyCard totals={money} /> : null}
        {overview ? <WeeklySummaryCard summary={overview.weeklySummary} /> : null}
      </div>
    </div>
  );
}
