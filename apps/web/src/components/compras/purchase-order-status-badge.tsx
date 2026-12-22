import {
  PURCHASE_ORDER_STATUS_LABELS,
  type PurchaseOrderStatus,
} from "@rlpapp/shared/compras/purchaseOrders";

import { Badge, type BadgeProps } from "@/components/ui/badge";

const STATUS_VARIANT: Record<PurchaseOrderStatus, BadgeProps["variant"]> = {
  draft: "muted",
  awaiting_authorization: "warning",
  authorized: "info",
  delivered: "success",
  invoiced: "neutral",
  cancelled: "danger",
};

export function PurchaseOrderStatusBadge({ status }: { status: PurchaseOrderStatus }) {
  return <Badge variant={STATUS_VARIANT[status]}>{PURCHASE_ORDER_STATUS_LABELS[status]}</Badge>;
}
