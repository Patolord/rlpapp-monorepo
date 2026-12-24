import { v, type Infer } from "convex/values";
import type { Id } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import { purchaseOrderStatus } from "../../schema/procurement";
import { listPurchaseOrders, type ListPurchaseOrdersArgs } from "./purchaseOrderQueries";

/** `listPurchaseOrders` para as tabelas: obra uma vez só e sem campos vazios. */
export const purchaseOrderCompactListValidator = v.object({
  projects: v.array(
    v.object({
      projectId: v.id("projects"),
      projectName: v.string(),
      projectLegacyNumber: v.optional(v.number()),
      projectSlug: v.optional(v.string()),
    })
  ),
  orders: v.array(
    v.object({
      _id: v.id("purchaseOrders"),
      number: v.string(),
      /** Posição da obra em `projects`. */
      project: v.number(),
      supplierName: v.string(),
      discipline: v.optional(v.string()),
      description: v.optional(v.string()),
      amountCents: v.number(),
      issuedAt: v.number(),
      expectedDeliveryAt: v.optional(v.number()),
      deliveredAt: v.optional(v.number()),
      invoiceNumber: v.optional(v.string()),
      status: purchaseOrderStatus,
      hasPdf: v.optional(v.literal(true)),
      pdfSharePointUrl: v.optional(v.string()),
      supersededById: v.optional(v.id("purchaseOrders")),
    })
  ),
  complete: v.boolean(),
});

export async function listPurchaseOrderRows(
  ctx: QueryCtx,
  args: ListPurchaseOrdersArgs
): Promise<Infer<typeof purchaseOrderCompactListValidator>> {
  const { orders, complete } = await listPurchaseOrders(ctx, args);
  const projects: Infer<typeof purchaseOrderCompactListValidator>["projects"] = [];
  const position = new Map<Id<"projects">, number>();
  const rows = orders.map((order) => {
    let project = position.get(order.projectId);
    if (project === undefined) {
      project = projects.length;
      position.set(order.projectId, project);
      projects.push({
        projectId: order.projectId,
        projectName: order.projectName,
        projectLegacyNumber: order.projectLegacyNumber ?? undefined,
        projectSlug: order.projectSlug ?? undefined,
      });
    }
    return {
      _id: order._id,
      number: order.number,
      project,
      supplierName: order.supplierName,
      discipline: order.discipline ?? undefined,
      description: order.description ?? undefined,
      amountCents: order.amountCents,
      issuedAt: order.issuedAt,
      expectedDeliveryAt: order.expectedDeliveryAt ?? undefined,
      deliveredAt: order.deliveredAt ?? undefined,
      invoiceNumber: order.invoiceNumber ?? undefined,
      status: order.status,
      hasPdf: order.hasPdf ? (true as const) : undefined,
      pdfSharePointUrl: order.pdfSharePointUrl ?? undefined,
      supersededById: order.supersededById ?? undefined,
    };
  });
  return { projects, orders: rows, complete };
}
