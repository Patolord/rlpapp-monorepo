import { api } from "@rlpapp/backend/convex/_generated/api";
import { Link } from "@tanstack/react-router";
import { useQuery } from "convex/react";
import { Map as MapIcon, Plus } from "lucide-react";
import { useMemo } from "react";

import { AttentionCard, type AttentionItem } from "@/components/dashboard/attention-card";
import { DashboardHeader } from "@/components/dashboard/dashboard-header";
import { ProjectFormDialog } from "@/components/engenharia/project-form-dialog";
import { Button, buttonVariants } from "@/components/ui/button";
import { useCan } from "@/hooks/use-can";
import { usePackedQuery } from "@/hooks/use-packed-query";
import { useCrewInService } from "@/hooks/use-crew-in-service";
import { useDayNow } from "@/hooks/use-day-now";
import { useNowEvery } from "@/hooks/use-now-every";
import { formatCompactCurrency, sumMoney } from "@/lib/diretoria/money";
import { obraRows, RECENT_STAGES_MS } from "@/lib/engenharia/engineering-home";
import { dayRange } from "@/lib/mapa/visits";
import { todayDateKey } from "@/lib/rh/time-clock";

import { ObrasBoard } from "./obras-board";
import { RecentStagesCard } from "./recent-stages-card";
import { VisitsTodayCard } from "./visits-today-card";

const CLOCK_MS = 60_000;

/**
 * Página inicial da Engenharia: as obras em andamento com a equipe de cada uma,
 * o que falta resolver, as visitas de hoje e o que o campo registrou.
 */
export function EngineeringHome() {
  const now = useNowEvery(CLOCK_MS);
  const today = todayDateKey(new Date(now));
  const dayNow = useDayNow(today);

  const canCreateObra = useCan("obras.gestao");
  const canSeeOrders = useCan("ordens.read");
  const canSeeStages = useCan("servicos.read");
  const canReviewStages = useCan("servicos.write");
  const canApproveMedicoes = useCan("medicoes.aprovar");

  const currentUser = useQuery(api.users.getCurrentUser);
  const obras = usePackedQuery(api.projects.list, {});
  const teams = usePackedQuery(api.projects.listTeams, {});
  const visits = usePackedQuery(api.serviceOrders.list, canSeeOrders ? dayRange(today) : "skip");
  const pendingOrders = usePackedQuery(api.serviceOrders.listPending, canSeeOrders ? {} : "skip");
  const recent = usePackedQuery(
    api.fieldServices.listRecentStages,
    canSeeStages ? { since: dayNow - RECENT_STAGES_MS } : "skip"
  );
  const medicoes = usePackedQuery(api.medicoes.getOverview, canApproveMedicoes ? {} : "skip");
  const crew = useCrewInService(today);

  const rows = useMemo(
    () => (obras && teams ? obraRows(obras, teams, today) : undefined),
    [obras, teams, today]
  );

  const items: AttentionItem[] = [];
  const add = (item: AttentionItem, count: number) => {
    if (count > 0) items.push(item);
  };
  if (rows) {
    const late = rows.filter((row) => row.late).length;
    add(
      {
        key: "late",
        value: String(late),
        label: late === 1 ? "obra com o prazo vencido" : "obras com o prazo vencido",
        urgent: true,
        to: "/engenharia/obras",
      },
      late
    );
    const withoutTeam = rows.filter((row) => row.team.length === 0).length;
    add(
      {
        key: "team",
        value: String(withoutTeam),
        label: withoutTeam === 1 ? "obra sem equipe" : "obras sem equipe",
        to: "/engenharia/equipes",
      },
      withoutTeam
    );
  }
  if (recent && canReviewStages) {
    const toReview = recent.stages.filter((stage) => stage.reviewedAt === null).length;
    const first = recent.stages.find((stage) => stage.reviewedAt === null);
    if (first) {
      items.push({
        key: "stages",
        value: recent.truncated ? `${toReview}+` : String(toReview),
        label: toReview === 1 ? "etapa do campo para conferir" : "etapas do campo para conferir",
        to: `/engenharia/obras/${first.projectSlug}/servicos`,
      });
    }
  }
  if (pendingOrders) {
    add(
      {
        key: "orders",
        value: String(pendingOrders.length),
        label:
          pendingOrders.length === 1
            ? "visita de manutenção com pendência"
            : "visitas de manutenção com pendência",
        to: "/engenharia/ordens-servico",
      },
      pendingOrders.length
    );
  }
  if (medicoes) {
    const cents = sumMoney(medicoes).awaitingApprovalCents;
    add(
      {
        key: "medicoes",
        value: formatCompactCurrency(cents),
        label: "em medições para aprovar",
        to: "/engenharia/medicoes",
      },
      cents
    );
  }
  const loading =
    !rows ||
    (canSeeStages && !recent) ||
    (canSeeOrders && !pendingOrders) ||
    (canApproveMedicoes && !medicoes);

  return (
    <div className="mx-auto max-w-[1400px] space-y-6 p-2">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <DashboardHeader firstName={currentUser?.name?.split(" ")[0] ?? ""} now={now} />
        <div className="flex gap-2">
          <Link to="/mapa" className={buttonVariants({ variant: "outline" })}>
            <MapIcon />
            Abrir o mapa
          </Link>
          {canCreateObra ? (
            <ProjectFormDialog
              trigger={
                <Button>
                  <Plus />
                  Nova obra
                </Button>
              }
            />
          ) : null}
        </div>
      </div>
      <div className="grid items-start gap-6 min-[88rem]:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <ObrasBoard rows={rows} crew={crew} />
        <AttentionCard title="Para resolver" items={items} loading={loading} />
      </div>
      <div className="grid items-start gap-6 lg:grid-cols-2">
        {canSeeOrders ? <VisitsTodayCard orders={visits?.orders} /> : null}
        {canSeeStages ? <RecentStagesCard stages={recent?.stages} /> : null}
      </div>
    </div>
  );
}
