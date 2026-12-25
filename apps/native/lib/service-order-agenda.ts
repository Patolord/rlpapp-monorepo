import type { Tone } from "@/lib/theme";
import type { OpenServiceOrder, ServiceVisit } from "@/lib/service-visits";
import { orderRoute, type RoutePoint } from "@rlpapp/shared/manutencao/route";
import type { ServiceOrderOutcome, ServiceOrderStatus } from "@rlpapp/shared/manutencao/serviceOrders";

// Agenda do técnico: junta o que o servidor mandou com as visitas do aparelho.

export const ORDER_STATUS_TONE: Record<ServiceOrderStatus, Tone> = {
  scheduled: "info",
  in_progress: "warning",
  completed: "success",
  canceled: "neutral",
};

export const OUTCOME_TONE: Record<ServiceOrderOutcome, Tone> = {
  done: "success",
  pending: "warning",
  return_needed: "warning",
};

const DAY_MS = 24 * 60 * 60 * 1000;

function dayStart(at: number): number {
  return new Date(at).setHours(0, 0, 0, 0);
}

export function isSameVisit(order: { _id: string; clientId: string | null }, visit: ServiceVisit): boolean {
  return visit.orderId === order._id || (order.clientId !== null && visit.clientId === order.clientId);
}

type Point = { at: number; lat?: number; lng?: number };

/** Onde o técnico esteve por último hoje: é de lá que a rota continua. */
export function lastSpot(points: readonly (Point | null)[], now: number): RoutePoint | null {
  const today = points.filter((point): point is Point => point !== null && dayStart(point.at) === dayStart(now));
  const last = today.sort((a, b) => b.at - a.at).find((point) => point.lat !== undefined && point.lng !== undefined);
  return last ? { lat: last.lat!, lng: last.lng! } : null;
}

/** As visitas de um dia na ordem da rota. */
export function inRoute<Order extends Pick<OpenServiceOrder, "address" | "date" | "position" | "fixedTime">>(
  orders: readonly Order[],
  from: RoutePoint | null = null,
  now = 0
): Order[] {
  const stops = orders.map((order) => ({
    order,
    address: order.address,
    date: order.date,
    // A agenda guardada por uma versão anterior do app não tem estes dois: vale a hora.
    position: order.position ?? null,
    fixedTime: order.fixedTime ?? true,
  }));
  return orderRoute(stops, { from, now }).map((stop) => stop.order);
}

export type AgendaGroups = {
  /** Começadas em outro aparelho; as deste aparelho vêm das visitas. */
  started: OpenServiceOrder[];
  late: OpenServiceOrder[];
  today: OpenServiceOrder[];
  upcoming: OpenServiceOrder[];
};

/** `from`: onde o técnico está; as de hoje saem na ordem da rota a partir dali. */
export function groupAgenda(
  orders: readonly OpenServiceOrder[],
  visits: readonly ServiceVisit[],
  now: number,
  from: RoutePoint | null = null
): AgendaGroups {
  const groups: AgendaGroups = { started: [], late: [], today: [], upcoming: [] };
  const today = dayStart(now);
  const rest = orders.filter((order) => !visits.some((visit) => isSameVisit(order, visit)));
  for (const order of rest.sort((a, b) => a.date - b.date)) {
    const day = dayStart(order.date);
    if (order.status === "in_progress") groups.started.push(order);
    else if (day < today) groups.late.push(order);
    else if (day === today) groups.today.push(order);
    else groups.upcoming.push(order);
  }
  groups.today = inRoute(groups.today, from, now);
  return groups;
}

export type DayPlan<Done> = {
  /** Visitas em andamento neste aparelho: vêm antes de qualquer outra. */
  active: ServiceVisit[];
  /** Para onde ir agora, quando não há visita em andamento. */
  next: OpenServiceOrder | null;
  /** O que falta hoje, fora as visitas em andamento e a próxima. */
  rest: OpenServiceOrder[];
  /** De dias anteriores, ainda por fazer. */
  late: OpenServiceOrder[];
  /** Concluídas hoje: as já recebidas pelo servidor e as que esperam o envio. */
  done: Done[];
  waiting: ServiceVisit[];
  /** A vez de cada visita que falta hoje: 1 é a primeira do dia. */
  turns: Map<string, number>;
};

/**
 * O dia do técnico de manutenção. A próxima visita é a que ele já começou em
 * outro aparelho, a primeira de hoje na rota, a atrasada mais antiga ou, sem nada para
 * hoje, a do próximo dia marcado.
 */
export function planDay<Done extends { _id: string; date: number; checkIn?: Point | null }>(
  agenda: { open: readonly OpenServiceOrder[]; recent: readonly Done[] },
  visits: readonly ServiceVisit[],
  now: number
): DayPlan<Done> {
  const spots = [...agenda.recent.map((order) => order.checkIn ?? null), ...visits.map((visit) => visit.checkIn)];
  const { started, late, today, upcoming } = groupAgenda(agenda.open, visits, now, lastSpot(spots, now));
  const active = visits.filter((visit) => !visit.finishedAt);
  const next = active.length > 0 ? null : (started[0] ?? today[0] ?? late[0] ?? upcoming[0] ?? null);
  const others = (orders: OpenServiceOrder[]) => orders.filter((order) => order !== next);
  const done = agenda.recent.filter((order) => dayStart(order.date) === dayStart(now));
  const waiting = visits.filter(
    (visit) =>
      visit.finishedAt &&
      dayStart(visit.checkIn.at) === dayStart(now) &&
      // Já recebida, só falta o aparelho apagar a cópia.
      !done.some((order) => order._id === visit.orderId)
  );
  const before = done.length + waiting.length + active.length + 1;
  return {
    active,
    next,
    rest: others([...started, ...today]),
    late: others(late),
    done,
    waiting,
    turns: new Map([...started, ...today].map((order, index) => [order._id, before + index])),
  };
}

export function dayLabel(at: number): string {
  return new Date(at).toLocaleDateString("pt-BR", { weekday: "short", day: "2-digit", month: "2-digit" });
}

export function dateTimeLabel(at: number): string {
  return new Date(at).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
}

export function hourLabel(at: number): string {
  return new Date(at).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
}

const capitalize = (label: string) => label.charAt(0).toUpperCase() + label.slice(1);

/** Dia curto, sem o ponto da abreviação: "Seg". */
function weekdayLabel(at: number): string {
  return capitalize(new Date(at).toLocaleDateString("pt-BR", { weekday: "short" }).replace(".", ""));
}

/** O que a linha da agenda diz antes do cliente: a hora, se for hoje; o dia da semana; ou a data. */
export function whenLabel(at: number, now: number): string {
  const days = Math.round(Math.abs(dayStart(at) - dayStart(now)) / DAY_MS);
  if (days === 0) return hourLabel(at);
  return days < 7 ? weekdayLabel(at) : new Date(at).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });
}

/** O que vem antes do cliente numa visita da rota: a hora combinada ou, sem ela, a vez ("2ª"). */
export function turnLabel(order: { date: number; fixedTime?: boolean }, turn: number, now: number): string {
  return order.fixedTime === false ? `${turn}ª` : whenLabel(order.date, now);
}

/** Tempo no cliente: "45 min", "1h 20min". */
export function durationLabel(ms: number): string {
  const minutes = Math.max(0, Math.floor(ms / 60_000));
  const hours = Math.floor(minutes / 60);
  if (hours === 0) return `${minutes} min`;
  return minutes % 60 === 0 ? `${hours}h` : `${hours}h ${minutes % 60}min`;
}

type Customer = {
  _id: string;
  name: string;
  address: string | null;
  /** Ausente na lista guardada por uma versão anterior do app. */
  sites?: readonly { name: string; address: string | null }[];
};

const searchable = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/** Clientes com o nome, o local ou o endereço digitado, sem ligar para acentos. */
export function findCustomers<Item extends Customer>(customers: readonly Item[], term: string): Item[] {
  const words = searchable(term).split(/\s+/).filter(Boolean);
  return customers.filter((customer) => {
    const places = (customer.sites ?? []).flatMap((site) => [site.name, site.address]);
    const text = searchable([customer.name, customer.address, ...places].filter(Boolean).join(" "));
    return words.every((word) => text.includes(word));
  });
}

const LAST_CUSTOMERS = 4;

/** Os últimos clientes atendidos, sem repetir. Recebe as visitas da mais nova para a mais antiga. */
export function lastCustomers<Item extends Customer>(
  recent: readonly { customerId: string | null }[],
  customers: readonly Item[]
): Item[] {
  const ids = [...new Set(recent.map((order) => order.customerId))];
  return ids.flatMap((id) => customers.find((customer) => customer._id === id) ?? []).slice(0, LAST_CUSTOMERS);
}

/** As próximas visitas separadas por dia: "Amanhã", "Sex., 25/12". Recebe a lista já em ordem. */
export function groupByDay<Order extends { date: number }>(
  orders: readonly Order[],
  now: number
): { label: string; orders: Order[] }[] {
  const days = new Map<number, Order[]>();
  for (const order of orders) {
    const day = dayStart(order.date);
    days.set(day, [...(days.get(day) ?? []), order]);
  }
  const tomorrow = new Date(dayStart(now)).setDate(new Date(now).getDate() + 1);
  return [...days].map(([day, list]) => ({ label: day === tomorrow ? "Amanhã" : capitalize(dayLabel(day)), orders: list }));
}
