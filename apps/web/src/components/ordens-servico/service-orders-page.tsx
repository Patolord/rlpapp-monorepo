import { api } from "@rlpapp/backend/convex/_generated/api";
import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";
import {
  SERVICE_ORDER_STATUS_LABELS,
  SERVICE_ORDER_TYPE_LABELS,
  SERVICE_ORDER_TYPES,
  type ServiceOrderStatus,
  type ServiceOrderType,
} from "@rlpapp/shared/manutencao/serviceOrders";
import { EmptyState, LoadingState } from "@rlpapp/ui/web";
import { Link } from "@tanstack/react-router";
import { ChevronLeft, ChevronRight, ClipboardList, Plus, Search } from "lucide-react";
import { useMemo, useState } from "react";

import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useCan } from "@/hooks/use-can";
import { usePackedQuery } from "@/hooks/use-packed-query";
import {
  monthOf,
  monthRange,
  monthTitle,
  searchServiceOrders,
  shiftMonth,
} from "@/lib/engenharia/service-orders";
import { cn } from "@/lib/utils";

import { DayRouteView } from "./day-route-view";
import { ServiceOrderFormDialog } from "./service-order-form-dialog";
import { ServiceOrdersCalendar } from "./service-orders-calendar";
import { ServiceOrdersTable } from "./service-orders-table";
import { TechnicianSelect } from "./technician-select";

type View = "list" | "calendar" | "route" | "reports" | "pending";

const ALL = "all";

export function ServiceOrdersPage() {
  const [view, setView] = useState<View>("list");
  const [month, setMonth] = useState(() => monthOf(Date.now()));
  const [search, setSearch] = useState("");
  const [technicianId, setTechnicianId] = useState<Id<"users"> | null>(null);
  const [type, setType] = useState<ServiceOrderType | typeof ALL>(ALL);
  const [status, setStatus] = useState<ServiceOrderStatus | typeof ALL>(ALL);
  const [creating, setCreating] = useState(false);
  const canWrite = useCan("ordens.write");

  const range = useMemo(() => monthRange(month), [month]);
  const period = usePackedQuery(
    api.serviceOrders.list,
    view === "pending" || view === "route"
      ? "skip"
      : {
          ...range,
          technicianId: technicianId ?? undefined,
          type: type === ALL ? undefined : type,
          status: view === "reports" ? "completed" : status === ALL ? undefined : status,
        }
  );
  const pending = usePackedQuery(api.serviceOrders.listPending, {});

  const source =
    view === "pending"
      ? pending
      : view === "reports"
        ? period?.orders.filter(
            // O relatório de uma visita importada já foi enviado pelo Auvo.
            (order) => order.reportSentAt === null && order.externalSource === null
          )
        : period?.orders;
  const orders = source ? searchServiceOrders(source, search) : undefined;
  const filtered = search.trim() !== "" || technicianId !== null || type !== ALL || status !== ALL;

  const views: Array<{ value: View; label: string }> = [
    { value: "list", label: "Lista" },
    { value: "calendar", label: "Calendário" },
    { value: "route", label: "Rota do dia" },
    { value: "reports", label: "Relatórios a enviar" },
    { value: "pending", label: pending ? `Pendências (${pending.length})` : "Pendências" },
  ];

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold">Ordens de serviço</h1>
          <p className="text-sm text-muted-foreground">
            Visitas de manutenção: agenda, check-ins, formulários e pendências.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link
            to="/engenharia/ordens-servico/formularios"
            className={buttonVariants({ variant: "outline" })}
          >
            Formulários
          </Link>
          {canWrite ? (
            <Link
              to="/engenharia/ordens-servico/importar"
              className={buttonVariants({ variant: "outline" })}
            >
              Importar do Auvo
            </Link>
          ) : null}
          {canWrite ? (
            <Button onClick={() => setCreating(true)}>
              <Plus />
              Nova OS
            </Button>
          ) : null}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <div
          className="inline-flex rounded-lg border bg-card p-0.5"
          role="group"
          aria-label="Ver como"
        >
          {views.map((option) => (
            <button
              key={option.value}
              type="button"
              aria-pressed={view === option.value}
              onClick={() => setView(option.value)}
              className={cn(
                "rounded-md px-3 py-1.5 text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring",
                view === option.value
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              {option.label}
            </button>
          ))}
        </div>
        {view === "pending" || view === "route" ? null : (
          <div className="flex items-center gap-1">
            <Button
              variant="ghost"
              size="icon"
              aria-label="Mês anterior"
              onClick={() => setMonth((current) => shiftMonth(current, -1))}
            >
              <ChevronLeft />
            </Button>
            <span className="min-w-36 text-center text-sm font-semibold">{monthTitle(month)}</span>
            <Button
              variant="ghost"
              size="icon"
              aria-label="Próximo mês"
              onClick={() => setMonth((current) => shiftMonth(current, 1))}
            >
              <ChevronRight />
            </Button>
          </div>
        )}
      </div>

      {view === "route" ? (
        <DayRouteView />
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Buscar cliente, número ou texto"
                aria-label="Buscar ordem de serviço"
                className="pl-8"
              />
            </div>
            {view === "pending" ? null : (
              <>
                <TechnicianSelect
                  id="os-filter-technician"
                  value={technicianId}
                  emptyLabel="Todos os técnicos"
                  onChange={setTechnicianId}
                />
                <Select
                  value={type}
                  onValueChange={(value) => setType(value as ServiceOrderType | typeof ALL)}
                >
                  <SelectTrigger aria-label="Tipo">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={ALL}>Todos os tipos</SelectItem>
                    {SERVICE_ORDER_TYPES.map((option) => (
                      <SelectItem key={option} value={option}>
                        {SERVICE_ORDER_TYPE_LABELS[option]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {view === "reports" ? null : (
                  <Select
                    value={status}
                    onValueChange={(value) => setStatus(value as ServiceOrderStatus | typeof ALL)}
                  >
                    <SelectTrigger aria-label="Situação">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={ALL}>Todas as situações</SelectItem>
                      {(Object.keys(SERVICE_ORDER_STATUS_LABELS) as ServiceOrderStatus[]).map(
                        (option) => (
                          <SelectItem key={option} value={option}>
                            {SERVICE_ORDER_STATUS_LABELS[option]}
                          </SelectItem>
                        )
                      )}
                    </SelectContent>
                  </Select>
                )}
              </>
            )}
          </div>

          {period?.truncated && view !== "pending" ? (
            <p className="text-sm text-amber-700">
              Este mês tem mais ordens de serviço do que a tela mostra. Filtre para ver as demais.
            </p>
          ) : null}

          {orders === undefined ? (
            <LoadingState />
          ) : view === "calendar" ? (
            <ServiceOrdersCalendar month={month} orders={orders} />
          ) : orders.length > 0 ? (
            <ServiceOrdersTable orders={orders} showPending={view === "pending"} />
          ) : (
            <div className="rounded-xl border bg-card">
              <EmptyState
                icon={<ClipboardList />}
                title={
                  view === "pending"
                    ? "Nenhuma pendência aberta"
                    : view === "reports"
                      ? "Nenhum relatório a enviar neste mês"
                      : filtered
                        ? "Nenhuma OS com esses filtros"
                        : "Nenhuma OS neste mês"
                }
                description={
                  view === "pending"
                    ? "Aparecem aqui as visitas que terminaram com algo a resolver."
                    : view === "reports"
                      ? "Aparecem aqui as visitas concluídas que ninguém marcou como enviadas ao cliente."
                      : "Abra uma OS aqui ou deixe o técnico abrir pelo app ao chegar no cliente."
                }
              />
            </div>
          )}
        </>
      )}

      {creating ? <ServiceOrderFormDialog onClose={() => setCreating(false)} /> : null}
    </div>
  );
}
