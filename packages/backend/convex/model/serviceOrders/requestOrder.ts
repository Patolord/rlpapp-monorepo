import type { Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";

/** A OS aberta para o pedido foi cancelada: o pedido volta para a fila do escritório. */
export async function reopenRequestOf(
  ctx: MutationCtx,
  orderId: Id<"serviceOrders">
): Promise<void> {
  const request = await ctx.db
    .query("customerRequests")
    .withIndex("by_serviceOrderId", (q) => q.eq("serviceOrderId", orderId))
    .first();
  if (!request) return;
  await ctx.db.patch("customerRequests", request._id, {
    status: "open",
    serviceOrderId: undefined,
    handledAt: undefined,
    handledByUserId: undefined,
  });
}
