import { api } from "@rlpapp/backend/convex/_generated/api";
import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";
import { expandPurchaseOrderRows } from "@rlpapp/shared/compras/purchaseOrderRows";
import {
  PURCHASE_ORDER_STATUS_LABELS,
  PURCHASE_ORDER_STATUSES,
  parsePurchaseOrderNumber,
  purchaseOrderQueryNow,
  type PurchaseOrderStatus,
} from "@rlpapp/shared/compras/purchaseOrders";
import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { Plus, Search, X } from "lucide-react";
import { useMemo, useState } from "react";

import { AuthShell } from "@/components/auth-shell";
import { PurchaseOrderDetailSheet } from "@/components/compras/purchase-order-detail-sheet";
import { PurchaseOrderFormDialog } from "@/components/compras/purchase-order-form-dialog";
import { PurchaseOrdersTable } from "@/components/compras/purchase-orders-table";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useCan } from "@/hooks/use-can";
import { useNow } from "@/hooks/use-now";
import { useStableQuery } from "@/hooks/use-stable-query";
import { cn } from "@/lib/utils";

type OrdensCompraSearch = { fila?: QueueKey };

export const Route = createFileRoute("/compras/ordens/")({
  // `?fila=` abre a tela numa fila (o aviso da conferência semanal das OCs usa).
  validateSearch: (search: Record<string, unknown>): OrdensCompraSearch => ({
    fila: parseQueue(search.fila),
  }),
  component: OrdensCompraPage,
});

type Overview = FunctionReturnType<typeof api.purchaseOrders.overview>;
type QueueKey =
  | "awaiting_authorization"
  | "deliveries_week"
  | "without_invoice"
  | "overdue_delivery"
  | "all";

const QUEUES: {
  key: QueueKey;
  label: string;
  count?: (overview: Overview) => number;
  empty: string;
}[] = [
  {
    key: "awaiting_authorization",
    label: "Aguardando autorização",
    count: (o) => o.awaitingAuthorization,
    empty: "Nenhuma OC aguardando autorização.",
  },
  {
    key: "deliveries_week",
    label: "Entregas da semana",
    count: (o) => o.deliveriesThisWeek,
    empty: "Nenhuma entrega prevista para esta semana.",
  },
  {
    key: "without_invoice",
    label: "Sem NF",
    count: (o) => o.withoutInvoice,
    empty: "Toda OC entregue já tem nota fiscal.",
  },
  {
    key: "overdue_delivery",
    label: "Entregas atrasadas",
    count: (o) => o.overdueDeliveries,
    empty: "Nenhuma entrega atrasada.",
  },
  { key: "all", label: "Todas", empty: "Nenhuma OC com esses filtros." },
];

/** A busca deste filtro parou no limite de leitura do servidor? */
function isQueueIncomplete(overview: Overview | undefined, queue: QueueKey): boolean {
  return queue !== "all" && (overview?.incomplete.includes(queue) ?? false);
}

function parseQueue(value: unknown): QueueKey | undefined {
  return QUEUES.find((q) => q.key === value)?.key;
}

const ALL_STATUSES = "__all__";
const LIST_LIMIT = 200;

function OrdensCompraPage() {
  return (
    <AuthShell>
      <OrdensCompraContent />
    </AuthShell>
  );
}

function OrdensCompraContent() {
  // Renovado a cada minuto: as filas de entrega acompanham o relógio com a tela aberta.
  const now = useNow();
  const queryNow = purchaseOrderQueryNow(now);
  const { fila } = Route.useSearch();
  const navigate = Route.useNavigate();
  const queue: QueueKey = fila ?? "awaiting_authorization";
  const setQueue = (key: QueueKey) => void navigate({ search: { fila: key }, replace: true });
  const [status, setStatus] = useState<PurchaseOrderStatus | null>(null);
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState<Id<"purchaseOrders"> | null>(null);
  const [creating, setCreating] = useState(false);
  const canWrite = useCan("compras.write");

  const searchedNumber = parsePurchaseOrderNumber(search)?.number ?? null;
  const overview = useStableQuery(api.purchaseOrders.overview, { now: queryNow });
  const queueResult = useStableQuery(
    api.purchaseOrders.listRows,
    !searchedNumber && queue !== "all" ? { view: queue, now: queryNow, limit: LIST_LIMIT } : "skip"
  );
  const otherResult = useQuery(
    api.purchaseOrders.listRows,
    searchedNumber
      ? { number: searchedNumber, limit: LIST_LIMIT }
      : queue === "all"
        ? { status: status ?? undefined, limit: LIST_LIMIT }
        : "skip"
  );
  const result = queueResult ?? otherResult;
  const orders = useMemo(() => result && expandPurchaseOrderRows(result), [result]);
  const current = QUEUES.find((q) => q.key === queue) ?? QUEUES[0];
  const disciplines = useMemo(
    () =>
      [...new Set((orders ?? []).flatMap((o) => (o.discipline ? [o.discipline] : [])))].sort(
        (a, b) => a.localeCompare(b, "pt-BR")
      ),
    [orders]
  );

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold">Ordens de compra</h1>
          <p className="text-sm text-muted-foreground">
            OCs de todas as obras. A partir de 01/01/2027 toda OC é emitida no app: aqui, em Nova
            OC, ou na aba Compras da obra.
          </p>
        </div>
        {canWrite ? (
          <Button className="shrink-0" onClick={() => setCreating(true)}>
            <Plus />
            Nova OC
          </Button>
        ) : null}
      </div>

      <div role="group" aria-label="Filas de OCs" className="flex flex-wrap gap-2">
        {QUEUES.map((item) => {
          const active = !searchedNumber && item.key === queue;
          const count = item.count && overview ? item.count(overview) : null;
          const atLimit = isQueueIncomplete(overview, item.key);
          return (
            <button
              key={item.key}
              type="button"
              aria-pressed={active}
              onClick={() => {
                setQueue(item.key);
                setSearch("");
              }}
              className={cn(
                "inline-flex items-center gap-2 rounded-md border px-3 py-1.5 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-ring",
                active
                  ? "border-primary bg-primary text-primary-foreground"
                  : "border-control-border bg-card hover:bg-muted"
              )}
            >
              {item.label}
              {count !== null ? (
                <span
                  className={cn(
                    "rounded-full px-1.5 text-xs tabular-nums",
                    active ? "bg-primary-foreground/20" : "bg-muted text-muted-foreground",
                    !active && count > 0 && item.key === "overdue_delivery" && "text-destructive"
                  )}
                >
                  {atLimit ? `${count}+` : count}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>

      <Card>
        <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative w-full sm:max-w-xs">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              aria-label="Buscar OC pelo número"
              placeholder="Número da OC (26.37838CO)"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="pr-8 pl-8"
            />
            {search ? (
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label="Limpar busca"
                className="absolute top-1/2 right-1 -translate-y-1/2"
                onClick={() => setSearch("")}
              >
                <X />
              </Button>
            ) : null}
          </div>
          {queue === "all" && !searchedNumber ? (
            <Select
              value={status ?? ALL_STATUSES}
              onValueChange={(v) =>
                setStatus(!v || v === ALL_STATUSES ? null : (v as PurchaseOrderStatus))
              }
            >
              <SelectTrigger className="w-full sm:w-56" aria-label="Status">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL_STATUSES}>Todos os status</SelectItem>
                {PURCHASE_ORDER_STATUSES.map((s) => (
                  <SelectItem key={s} value={s}>
                    {PURCHASE_ORDER_STATUS_LABELS[s]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : null}
        </CardHeader>
        {search && !searchedNumber ? (
          <p className="px-6 pb-3 text-xs text-muted-foreground">
            Digite o número completo, no formato AA.NNNNNCO.
          </p>
        ) : null}
        <CardContent className="p-0">
          <PurchaseOrdersTable
            orders={orders ?? []}
            loading={orders === undefined}
            emptyMessage={
              searchedNumber ? `Nenhuma OC com o número ${searchedNumber}.` : current.empty
            }
            showProject
            now={now}
            onSelect={setSelectedId}
          />
          {result && !result.complete ? (
            <p className="border-t px-6 py-3 text-xs text-muted-foreground">
              Este filtro passou do limite de leitura: a lista pode não ter todas as OCs. Busque
              pelo número para achar uma OC específica.
            </p>
          ) : orders && orders.length >= LIST_LIMIT ? (
            <p className="border-t px-6 py-3 text-xs text-muted-foreground">
              Mostrando as {LIST_LIMIT} OCs mais recentes. Busque pelo número para achar uma OC
              mais antiga.
            </p>
          ) : null}
        </CardContent>
      </Card>

      <PurchaseOrderDetailSheet
        purchaseOrderId={selectedId}
        onOpenChange={(open) => {
          if (!open) setSelectedId(null);
        }}
        onSelect={setSelectedId}
        disciplineSuggestions={disciplines}
      />
      {canWrite ? (
        <PurchaseOrderFormDialog
          open={creating}
          onOpenChange={setCreating}
          disciplineSuggestions={disciplines}
          onCreated={setSelectedId}
        />
      ) : null}
    </div>
  );
}
