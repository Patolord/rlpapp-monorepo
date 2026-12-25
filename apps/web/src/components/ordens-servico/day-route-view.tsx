import { api } from "@rlpapp/backend/convex/_generated/api";
import { mapsRouteUrl, routeKm } from "@rlpapp/shared/manutencao/route";
import { SERVICE_ORDER_TYPE_LABELS } from "@rlpapp/shared/manutencao/serviceOrders";
import { EmptyState, LoadingState } from "@rlpapp/ui/web";
import { visitTitle } from "@rlpapp/shared/manutencao/sites";
import { Link } from "@tanstack/react-router";
import { useQuery } from "convex/react";
import { Check, ChevronLeft, ChevronRight, Navigation, Route as RouteIcon } from "lucide-react";
import { lazy, useMemo, useState } from "react";

import { LazyMapFrame } from "@/components/leaflet/lazy-map-frame";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { dayRange, technicianRoutes, type TechnicianRoute } from "@/lib/engenharia/day-routes";
import { clockTime } from "@/lib/engenharia/service-orders";

const DayRouteMap = lazy(() => import("./day-route-map"));

function StopRow({ stop, turn }: { stop: TechnicianRoute["stops"][number]; turn: number }) {
  return (
    <li className="flex items-start gap-3 px-4 py-2.5">
      <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-semibold tabular-nums">
        {stop.status === "completed" ? <Check className="size-3.5" aria-label="Concluída" /> : turn}
      </span>
      <div className="min-w-0 flex-1 text-sm">
        <Link
          to="/engenharia/ordens-servico/$orderId"
          params={{ orderId: stop._id }}
          className="block truncate font-medium hover:underline"
        >
          {visitTitle(stop)}
        </Link>
        <p className="truncate text-xs text-muted-foreground">
          {stop.address ?? "Sem endereço"} · {SERVICE_ORDER_TYPE_LABELS[stop.type]}
        </p>
        {stop.position === null ? (
          <p className="text-xs text-amber-700">Ainda sem posição no mapa: ficou fora da conta.</p>
        ) : null}
      </div>
      {stop.status === "in_progress" ? (
        <Badge variant="warning">No cliente</Badge>
      ) : stop.fixedTime || stop.status === "completed" ? (
        <span className="text-sm font-medium tabular-nums">{clockTime(stop.date)}</span>
      ) : null}
    </li>
  );
}

function RouteCard({ route }: { route: TechnicianRoute }) {
  const left = route.stops.filter((stop) => stop.status === "scheduled");
  const mapsUrl = mapsRouteUrl(left);
  const km = routeKm(route.stops);
  return (
    <section className="overflow-hidden rounded-xl border bg-card">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
        <div className="flex items-center gap-2.5">
          <span className="size-3 rounded-full" style={{ backgroundColor: route.color }} />
          <div>
            <h2 className="text-base font-semibold">{route.name}</h2>
            <p className="text-xs text-muted-foreground">
              {route.stops.length === 1 ? "1 visita" : `${route.stops.length} visitas`}
              {km >= 0.1
                ? ` · ${km.toLocaleString("pt-BR", { maximumFractionDigits: 1 })} km em linha reta`
                : null}
            </p>
          </div>
        </div>
        {mapsUrl ? (
          <a
            href={mapsUrl}
            target="_blank"
            rel="noreferrer"
            className={buttonVariants({ variant: "outline", size: "sm" })}
          >
            <Navigation />
            Abrir no Google Maps
          </a>
        ) : null}
      </div>
      <ol className="divide-y">
        {route.stops.map((stop, index) => (
          <StopRow key={stop._id} stop={stop} turn={index + 1} />
        ))}
      </ol>
    </section>
  );
}

/** As visitas de um dia, na ordem da rota de cada técnico. */
export function DayRouteView() {
  const [offset, setOffset] = useState(0);
  const range = useMemo(() => dayRange(Date.now(), offset), [offset]);
  const stops = useQuery(api.visitRoutes.day, range);
  const routes = useMemo(() => (stops ? technicianRoutes(stops, Date.now()) : undefined), [stops]);
  const title = new Date(range.from).toLocaleDateString("pt-BR", {
    weekday: "long",
    day: "2-digit",
    month: "2-digit",
  });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="ghost"
          size="icon"
          aria-label="Dia anterior"
          onClick={() => setOffset((current) => current - 1)}
        >
          <ChevronLeft />
        </Button>
        <span className="min-w-44 text-center text-sm font-semibold first-letter:uppercase">
          {title}
        </span>
        <Button
          variant="ghost"
          size="icon"
          aria-label="Próximo dia"
          onClick={() => setOffset((current) => current + 1)}
        >
          <ChevronRight />
        </Button>
        {offset === 0 ? null : (
          <Button variant="outline" size="sm" onClick={() => setOffset(0)}>
            Hoje
          </Button>
        )}
        <p className="text-sm text-muted-foreground">
          A hora combinada é respeitada; as outras visitas entram pela proximidade.
        </p>
      </div>
      {routes === undefined ? (
        <LoadingState />
      ) : routes.length === 0 ? (
        <div className="rounded-xl border bg-card">
          <EmptyState icon={<RouteIcon />} title="Nenhuma visita neste dia" />
        </div>
      ) : (
        <div className="grid items-start gap-4 lg:grid-cols-2">
          <div className="space-y-4">
            {routes.map((route) => (
              <RouteCard key={route.technicianId ?? "none"} route={route} />
            ))}
          </div>
          <LazyMapFrame className="h-[28rem]">
            <div className="isolate h-[28rem]">
              <DayRouteMap routes={routes} />
            </div>
          </LazyMapFrame>
        </div>
      )}
    </div>
  );
}
