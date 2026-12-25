/**
 * Ordem das visitas do dia de um técnico. Hora marcada pelo escritório manda; as
 * demais entram pela proximidade, sem atrasar quem tem hora. As distâncias são em
 * linha reta: servem para ordenar, não para prometer horário.
 */
import { byNeighborhood } from "./routines";

export type RoutePoint = { lat: number; lng: number };

export type RouteStop = {
  address: string | null;
  /** `null`: ainda não sabemos onde fica. */
  position: RoutePoint | null;
  date: number;
  /** Hora combinada com o cliente, que a rota respeita. */
  fixedTime: boolean;
};

const MINUTE = 60_000;
/** Tempo no cliente usado para saber se cabe outra visita antes da hora marcada. */
const VISIT_MS = 60 * MINUTE;
/** Cidade a uns 25 km/h, com a volta das ruas sobre a linha reta. */
const TRAVEL_MS_PER_KM = 3 * MINUTE;
/** Atraso tolerado numa hora marcada para aproveitar o caminho. */
const LATE_TOLERANCE_MS = 15 * MINUTE;
/** O Google Maps aceita até 9 paradas antes do destino. */
const MAX_MAPS_STOPS = 10;

export function distanceKm(a: RoutePoint, b: RoutePoint): number {
  const rad = Math.PI / 180;
  const h =
    Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lng - a.lng) * rad) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

const between = (a: RoutePoint | null, b: RoutePoint | null) => (a && b ? distanceKm(a, b) : 0);

/** Soma das distâncias em linha reta, pulando quem não tem posição. */
export function routeKm(stops: readonly Pick<RouteStop, "position">[], from: RoutePoint | null = null): number {
  let here = from;
  let total = 0;
  for (const { position } of stops) {
    total += between(here, position);
    here = position ?? here;
  }
  return total;
}

/** Da parada atual, sempre a mais próxima que não atrase a próxima hora marcada. */
function walk<Stop extends RouteStop>(
  stops: readonly Stop[],
  from: RoutePoint | null,
  startAt: number,
  first?: Stop
): Stop[] {
  const left = new Set(stops);
  const route: Stop[] = [];
  let here = from;
  let time = startAt;
  const nearest = (options: Stop[]) =>
    options.reduce<Stop | undefined>(
      (best, stop) => (best && between(here, best.position) <= between(here, stop.position) ? best : stop),
      undefined
    );
  while (left.size > 0) {
    const timed = [...left].filter((stop) => stop.fixedTime);
    const soonest = Math.min(...timed.map((stop) => stop.date));
    const appointment = nearest(timed.filter((stop) => stop.date === soonest));
    const flexible =
      first && left.has(first) && !first.fixedTime ? first : nearest([...left].filter((stop) => !stop.fixedTime));
    let next = (flexible ?? appointment)!;
    if (flexible && appointment) {
      const km = between(here, flexible.position) + between(flexible.position, appointment.position);
      const arrival = time + VISIT_MS + km * TRAVEL_MS_PER_KM;
      if (arrival > appointment.date + LATE_TOLERANCE_MS) next = appointment;
    }
    time += between(here, next.position) * TRAVEL_MS_PER_KM;
    if (next.fixedTime) time = Math.max(time, next.date);
    time += VISIT_MS;
    here = next.position ?? here;
    route.push(next);
    left.delete(next);
  }
  return route;
}

/**
 * As visitas na ordem da rota. `from` é onde o técnico está (a última visita);
 * sem ela, começa pela visita que deixa o caminho mais curto. Quem não tem
 * posição nem hora marcada fica no fim, com os vizinhos de CEP juntos.
 */
export function orderRoute<Stop extends RouteStop>(
  stops: readonly Stop[],
  { from = null, now = 0 }: { from?: RoutePoint | null; now?: number } = {}
): Stop[] {
  const placed = stops.filter((stop) => stop.position || stop.fixedTime);
  const lost = stops
    .filter((stop) => !stop.position && !stop.fixedTime)
    .sort((a, b) => byNeighborhood(a.address, b.address));
  if (placed.length === 0) return lost;
  const startAt = Math.max(now, Math.min(...stops.map((stop) => stop.date)));
  const starts = from ? [] : placed.filter((stop) => !stop.fixedTime);
  let best = walk(placed, from, startAt);
  for (const first of starts) {
    const route = walk(placed, from, startAt, first);
    if (routeKm(route) < routeKm(best)) best = route;
  }
  return [...best, ...lost];
}

/** Abre o trajeto no Google Maps, saindo de onde a pessoa está. Até 10 paradas. */
export function mapsRouteUrl(stops: readonly Pick<RouteStop, "address" | "position">[]): string | null {
  const places = stops
    .flatMap(({ address, position }) => address ?? (position ? `${position.lat},${position.lng}` : []))
    .slice(0, MAX_MAPS_STOPS);
  const destination = places.pop();
  if (!destination) return null;
  const waypoints = places.length > 0 ? `&waypoints=${encodeURIComponent(places.join("|"))}` : "";
  return `https://www.google.com/maps/dir/?api=1&travelmode=driving&destination=${encodeURIComponent(destination)}${waypoints}`;
}
