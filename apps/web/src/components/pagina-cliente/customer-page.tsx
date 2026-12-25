import { api } from "@rlpapp/backend/convex/_generated/api";
import { SERVICE_ORDER_TYPE_LABELS } from "@rlpapp/shared/manutencao/serviceOrders";
import { LoadingState } from "@rlpapp/ui/web";
import { useConvexAuth, useMutation, useQuery } from "convex/react";
import { Plus } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  quotesToAnswer,
  visitDay,
  type CustomerPage as CustomerPageData,
  type CustomerPageSearch,
  type CustomerPageTab,
} from "@/lib/engenharia/customer-page";
import { cn } from "@/lib/utils";

import { CustomerPageClosed, CustomerPageShell } from "./customer-page-shell";
import { EquipmentTab } from "./equipment-tab";
import { PlansTab } from "./plans-tab";
import { QuotesTab } from "./quotes-tab";
import { RequestDialog } from "./request-dialog";
import { RequestsTab } from "./requests-tab";
import { VisitsTab } from "./visits-tab";

const ALL_SITES = "todos";

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="px-5 py-4">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-1 text-sm font-semibold">{children}</dd>
    </div>
  );
}

function Summary({ page }: { page: CustomerPageData }) {
  const [next] = page.upcoming;
  const [last] = page.visits;
  const pending = page.visits.filter((visit) => visit.pendingNote).length;
  return (
    <dl className="grid divide-y rounded-xl border bg-card sm:grid-cols-3 sm:divide-x sm:divide-y-0">
      <Fact label="Próxima visita">
        {page.inProgress ? (
          "Técnico no local agora"
        ) : next ? (
          <>
            <span className="block first-letter:uppercase">{visitDay(next)}</span>
            <span className="font-normal text-muted-foreground">
              {SERVICE_ORDER_TYPE_LABELS[next.type]}
            </span>
          </>
        ) : (
          "Nenhuma agendada"
        )}
      </Fact>
      <Fact label="Última visita">
        {last ? (
          <>
            <span className="block first-letter:uppercase">{visitDay(last)}</span>
            <span className="font-normal text-muted-foreground">
              {SERVICE_ORDER_TYPE_LABELS[last.type]}
            </span>
          </>
        ) : (
          "Ainda não houve"
        )}
      </Fact>
      <Fact label="Pendências em aberto">
        {pending === 0 ? "Nenhuma" : pending === 1 ? "1 visita" : `${pending} visitas`}
      </Fact>
    </dl>
  );
}

/** O que o cliente acompanha pelo link dele: visitas, PMOC, equipamentos e pedidos. */
export function CustomerPage({
  token,
  search,
  onSearchChange,
}: {
  token: string;
  search: CustomerPageSearch;
  onSearchChange: (search: CustomerPageSearch) => void;
}) {
  const siteId = search.local;
  const page = useQuery(api.customerPages.open, { token, siteId });
  const markOpened = useMutation(api.customerPages.markOpened);
  const { isLoading, isAuthenticated } = useConvexAuth();
  const [requesting, setRequesting] = useState(false);

  // A conferência de alguém da equipe não conta como abertura do cliente.
  const countsAsOpened = !isLoading && !isAuthenticated;
  useEffect(() => {
    if (countsAsOpened) markOpened({ token }).catch(console.error);
  }, [countsAsOpened, markOpened, token]);

  if (page === undefined) {
    return (
      <CustomerPageShell>
        <LoadingState />
      </CustomerPageShell>
    );
  }
  if (page === null) {
    return (
      <CustomerPageShell>
        <CustomerPageClosed />
      </CustomerPageShell>
    );
  }

  const [onlySite] = page.sites.length === 1 ? page.sites : [];
  const toAnswer = quotesToAnswer(page.quotes, Date.now());
  const tabs: Array<{ value: CustomerPageTab; label: string }> = [
    { value: "visitas", label: "Visitas" },
    ...(page.plans.length > 0 ? [{ value: "pmoc" as const, label: "PMOC" }] : []),
    ...(page.quotes.length > 0
      ? [{ value: "orcamentos" as const, label: toAnswer ? `Orçamentos (${toAnswer})` : "Orçamentos" }]
      : []),
    { value: "equipamentos", label: "Equipamentos" },
    { value: "pedidos", label: "Pedidos" },
  ];
  const tab = tabs.find(({ value }) => value === search.aba)?.value ?? "visitas";
  const siteItems = [
    { value: ALL_SITES, label: "Todos os locais" },
    ...page.sites.map((site) => ({ value: site._id as string, label: site.name })),
  ];

  return (
    <CustomerPageShell>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold text-balance">{onlySite?.name ?? page.customerName}</h1>
          <p className="text-sm text-muted-foreground">
            {onlySite?.address ?? "Manutenção dos seus equipamentos de ar-condicionado"}
          </p>
        </div>
        <Button className="w-full sm:w-auto" onClick={() => setRequesting(true)}>
          <Plus />
          Pedir atendimento
        </Button>
      </div>

      {page.sites.length > 1 ? (
        <Select
          value={siteId ?? ALL_SITES}
          onValueChange={(value) =>
            onSearchChange({ ...search, local: value === ALL_SITES ? undefined : value })
          }
        >
          <SelectTrigger aria-label="Local" className="w-full sm:w-80">
            <SelectValue className="text-left" />
          </SelectTrigger>
          <SelectContent>
            {siteItems.map((item) => (
              <SelectItem key={item.value} value={item.value}>
                {item.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      ) : null}

      <Summary page={page} />

      <div className="space-y-4">
        <nav className="-mx-4 flex gap-6 overflow-x-auto border-b px-4 sm:mx-0 sm:px-0" aria-label="Seções">
          {tabs.map(({ value, label }) => (
            <button
              key={value}
              type="button"
              aria-current={tab === value ? "page" : undefined}
              onClick={() => onSearchChange({ ...search, aba: value })}
              className={cn(
                "-mb-px border-b-2 py-3 text-sm font-medium whitespace-nowrap outline-none focus-visible:ring-2 focus-visible:ring-ring",
                tab === value
                  ? "border-primary text-primary"
                  : "border-transparent text-muted-foreground hover:text-foreground"
              )}
            >
              {label}
            </button>
          ))}
        </nav>
        {tab === "visitas" ? <VisitsTab token={token} page={page} /> : null}
        {tab === "pmoc" ? <PlansTab token={token} plans={page.plans} /> : null}
        {tab === "orcamentos" ? <QuotesTab page={page} /> : null}
        {tab === "equipamentos" ? <EquipmentTab token={token} siteId={siteId} /> : null}
        {tab === "pedidos" ? <RequestsTab requests={page.requests} /> : null}
      </div>

      {requesting ? (
        <RequestDialog
          token={token}
          sites={page.sites}
          initialSiteId={siteId ?? onlySite?._id}
          onSent={() => {
            setRequesting(false);
            onSearchChange({ ...search, aba: "pedidos" });
          }}
          onClose={() => setRequesting(false)}
        />
      ) : null}
    </CustomerPageShell>
  );
}
