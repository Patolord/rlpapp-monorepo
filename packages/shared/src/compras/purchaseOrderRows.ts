import type { PurchaseOrderStatus } from "./purchaseOrders";

/** Resposta de `purchaseOrders.listRows`: cada obra vem uma vez só. */
type PurchaseOrderCompactList<OrderId, ProjectId> = {
  projects: {
    projectId: ProjectId;
    projectName: string;
    projectLegacyNumber?: number;
    projectSlug?: string;
  }[];
  orders: {
    _id: OrderId;
    number: string;
    /** Posição da obra em `projects`. */
    project: number;
    supplierName: string;
    discipline?: string;
    description?: string;
    amountCents: number;
    issuedAt: number;
    expectedDeliveryAt?: number;
    deliveredAt?: number;
    invoiceNumber?: string;
    status: PurchaseOrderStatus;
    hasPdf?: true;
    pdfSharePointUrl?: string;
    supersededById?: OrderId;
  }[];
};

/** As OCs com a obra e os nulos de volta em cada linha. */
export function expandPurchaseOrderRows<OrderId, ProjectId>(
  list: PurchaseOrderCompactList<OrderId, ProjectId>
) {
  return list.orders.map((order) => {
    const project = list.projects[order.project]!;
    return {
      _id: order._id,
      number: order.number,
      projectId: project.projectId,
      projectName: project.projectName,
      projectLegacyNumber: project.projectLegacyNumber ?? null,
      projectSlug: project.projectSlug ?? null,
      supplierName: order.supplierName,
      discipline: order.discipline ?? null,
      description: order.description ?? null,
      amountCents: order.amountCents,
      issuedAt: order.issuedAt,
      expectedDeliveryAt: order.expectedDeliveryAt ?? null,
      deliveredAt: order.deliveredAt ?? null,
      invoiceNumber: order.invoiceNumber ?? null,
      status: order.status,
      hasPdf: order.hasPdf ?? false,
      pdfSharePointUrl: order.pdfSharePointUrl ?? null,
      supersededById: order.supersededById ?? null,
    };
  });
}
