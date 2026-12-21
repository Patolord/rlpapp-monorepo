import type { ServiceOrderRow } from "@/lib/engenharia/service-orders";

/** Check-in de uma OS com posição: entra no mapa. */
export type VisitPin = {
  orderId: string;
  number: number;
  customerName: string;
  technicianName: string | null;
  checkInAt: number;
  /** `null` enquanto o técnico está no cliente. */
  checkOutAt: number | null;
  latitude: number;
  longitude: number;
};

export const VISIT_COLOR = "#7c3aed";

/** Período [from, to) em ms de um dia ("2026-12-21") de São Paulo, UTC-3 o ano todo. */
export function dayRange(dateKey: string): { from: number; to: number } {
  const from = Date.parse(`${dateKey}T00:00:00-03:00`);
  return { from, to: from + 24 * 60 * 60 * 1000 };
}

/** Check-ins com posição, quem ainda está no cliente primeiro e depois o mais recente. */
export function visitPins(orders: readonly ServiceOrderRow[]): VisitPin[] {
  return orders
    .flatMap((order) => {
      const { checkIn } = order;
      if (order.status === "canceled" || checkIn?.lat === undefined || checkIn.lng === undefined) {
        return [];
      }
      return [
        {
          orderId: order._id,
          number: order.number,
          customerName: order.customerName,
          technicianName: order.technicianName,
          checkInAt: checkIn.at,
          checkOutAt: order.checkOut?.at ?? null,
          latitude: checkIn.lat,
          longitude: checkIn.lng,
        },
      ];
    })
    .sort(
      (a, b) =>
        Number(a.checkOutAt !== null) - Number(b.checkOutAt !== null) || b.checkInAt - a.checkInAt
    );
}
