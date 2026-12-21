import type { Tone } from "@/lib/theme";
import type { OpenServiceOrder, ServiceVisit } from "@/lib/service-visits";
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

function dayStart(at: number): number {
  return new Date(at).setHours(0, 0, 0, 0);
}

export function isSameVisit(order: { _id: string; clientId: string | null }, visit: ServiceVisit): boolean {
  return visit.orderId === order._id || (order.clientId !== null && visit.clientId === order.clientId);
}

export type AgendaGroups = {
  /** Começadas em outro aparelho; as deste aparelho vêm das visitas. */
  started: OpenServiceOrder[];
  late: OpenServiceOrder[];
  today: OpenServiceOrder[];
  upcoming: OpenServiceOrder[];
};

export function groupAgenda(orders: readonly OpenServiceOrder[], visits: readonly ServiceVisit[], now: number): AgendaGroups {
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
  return groups;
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
