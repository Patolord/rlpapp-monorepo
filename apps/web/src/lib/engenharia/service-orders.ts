import type { api } from "@rlpapp/backend/convex/_generated/api";
import type { ServiceOrderStatus } from "@rlpapp/shared/manutencao/serviceOrders";
import type { FunctionReturnType } from "convex/server";

export type ServiceOrderRow = FunctionReturnType<typeof api.serviceOrders.list>["orders"][number];
export type ServiceOrderDetail = NonNullable<FunctionReturnType<typeof api.serviceOrders.get>>;
/** O que o relatório mostra: a OS inteira no escritório, ou só a parte do cliente no link. */
export type VisitReport = NonNullable<FunctionReturnType<typeof api.visitReports.open>> &
  Partial<Pick<ServiceOrderDetail, "scheduledFor" | "description" | "pendingResolvedByName">>;

/** Mês de calendário (`month` de 0 a 11), no fuso de quem olha. */
export type CalendarMonth = { year: number; month: number };

export function monthOf(timestamp: number): CalendarMonth {
  const date = new Date(timestamp);
  return { year: date.getFullYear(), month: date.getMonth() };
}

export function shiftMonth({ year, month }: CalendarMonth, months: number): CalendarMonth {
  return monthOf(new Date(year, month + months, 1).getTime());
}

/** Início do mês e do mês seguinte, em ms: o período [from, to) que a lista busca. */
export function monthRange({ year, month }: CalendarMonth): { from: number; to: number } {
  return {
    from: new Date(year, month, 1).getTime(),
    to: new Date(year, month + 1, 1).getTime(),
  };
}

export function monthTitle({ year, month }: CalendarMonth): string {
  const label = new Date(year, month, 1).toLocaleDateString("pt-BR", {
    month: "long",
    year: "numeric",
  });
  return label.charAt(0).toUpperCase() + label.slice(1);
}

/** Semanas (domingo a sábado) do mês; `null` nos dias que são de outro mês. */
export function monthWeeks({ year, month }: CalendarMonth): Array<Array<number | null>> {
  const leading = new Date(year, month, 1).getDay();
  const days = new Date(year, month + 1, 0).getDate();
  const cells = [
    ...Array.from({ length: leading }, () => null),
    ...Array.from({ length: days }, (_, index) => index + 1),
  ];
  while (cells.length % 7 !== 0) cells.push(null);
  return Array.from({ length: cells.length / 7 }, (_, week) => cells.slice(week * 7, week * 7 + 7));
}

export function shortDateTime(timestamp: number): string {
  return new Date(timestamp).toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function clockTime(timestamp: number): string {
  return new Date(timestamp).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
}

/** Tempo no cliente: "45 min", "2h", "1h20". */
export function visitDuration(from: number, to: number): string {
  const minutes = Math.max(0, Math.round((to - from) / 60_000));
  if (minutes < 60) return `${minutes} min`;
  const rest = minutes % 60;
  return `${Math.floor(minutes / 60)}h${rest === 0 ? "" : String(rest).padStart(2, "0")}`;
}

/** Timestamp → valor de um `<input type="datetime-local">`, no fuso de quem olha. */
export function toDateTimeInput(timestamp: number): string {
  const date = new Date(timestamp);
  return new Date(timestamp - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

export function fromDateTimeInput(value: string): number | null {
  const timestamp = new Date(value).getTime();
  return value && Number.isFinite(timestamp) ? timestamp : null;
}

export const SERVICE_ORDER_STATUS_VARIANT = {
  scheduled: "info",
  in_progress: "warning",
  completed: "success",
  canceled: "muted",
} as const satisfies Record<ServiceOrderStatus, string>;

export const SERVICE_ORDER_STATUS_COLOR: Record<ServiceOrderStatus, string> = {
  scheduled: "#2563eb",
  in_progress: "#d97706",
  completed: "#16a34a",
  canceled: "#94a3b8",
};

/** Algum dos textos contém a busca, sem ligar para acento? */
export function matchesSearch(
  parts: Array<string | number | null | undefined>,
  search: string
): boolean {
  const plain = (text: string) =>
    text
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase();
  return plain(parts.filter((part) => part != null).join(" ")).includes(plain(search.trim()));
}

/** OS em que algum texto visível na lista contém a busca. */
export function searchServiceOrders(orders: ServiceOrderRow[], search: string): ServiceOrderRow[] {
  return orders.filter((order) =>
    matchesSearch(
      [
        order.number,
        order.customerName,
        order.siteName,
        order.address,
        order.technicianName,
        order.description,
        order.pendingNote,
      ],
      search
    )
  );
}
