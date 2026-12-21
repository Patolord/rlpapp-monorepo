import { expect, test } from "vitest";

import type { ServiceOrderRow } from "@/lib/engenharia/service-orders";

import { visitPins } from "./visits";

test("só check-in com posição; quem está no cliente vem antes", () => {
  const order = (number: number, extra: Partial<ServiceOrderRow>) =>
    ({
      _id: `os${number}`,
      number,
      status: "completed",
      customerName: "ETC",
      technicianName: "Ana",
      checkIn: { at: number, lat: -23, lng: -46 },
      checkOut: { at: 100 },
      ...extra,
    }) as ServiceOrderRow;
  const pins = visitPins([
    order(1, {}),
    order(2, {}),
    order(3, { status: "in_progress", checkOut: null }),
    order(4, { checkIn: { at: 4 } }),
    order(5, { checkIn: null }),
    order(6, { status: "canceled" }),
  ]);
  expect(pins.map((pin) => pin.number)).toEqual([3, 2, 1]);
});
