import { v, type Infer } from "convex/values";
import type { QueryCtx } from "../../_generated/server";
import { serviceOrderStatus, serviceOrderType } from "../../schema/serviceOrders";
import { userName, type UserNames } from "./orders";
import { hasFixedTime, placesOf, placeValidator } from "./places";

// As visitas de um dia, com o que a tela precisa para ordenar pela rota
// (@rlpapp/shared/manutencao/route, a mesma conta do app do técnico).

const DAY_LIMIT = 300;

export const dayStopValidator = v.object({
  _id: v.id("serviceOrders"),
  number: v.number(),
  type: serviceOrderType,
  status: serviceOrderStatus,
  customerName: v.string(),
  address: v.union(v.string(), v.null()),
  technicianId: v.union(v.id("users"), v.null()),
  technicianName: v.union(v.string(), v.null()),
  date: v.number(),
  fixedTime: v.boolean(),
  position: v.union(placeValidator, v.null()),
});

export async function dayStops(
  ctx: QueryCtx,
  { from, to }: { from: number; to: number }
): Promise<Infer<typeof dayStopValidator>[]> {
  const found = await ctx.db
    .query("serviceOrders")
    .withIndex("by_date", (q) => q.gte("date", from).lt("date", to))
    .take(DAY_LIMIT);
  const orders = found.filter((order) => order.status !== "canceled");
  const places = await placesOf(ctx, orders);
  const names: UserNames = new Map();
  const stops: Infer<typeof dayStopValidator>[] = [];
  for (const [index, order] of orders.entries()) {
    stops.push({
      _id: order._id,
      number: order.number,
      type: order.type,
      status: order.status,
      customerName: order.customerName,
      address: order.address ?? null,
      technicianId: order.technicianId ?? null,
      technicianName: order.technicianId ? await userName(ctx, names, order.technicianId) : null,
      date: order.date,
      fixedTime: hasFixedTime(order),
      position: places[index],
    });
  }
  return stops;
}
