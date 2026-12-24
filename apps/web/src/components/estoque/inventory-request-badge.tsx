import {
  INVENTORY_REQUEST_STATUS_LABELS,
  inventoryRequestDisplayStatus,
  type InventoryRequestDisplayStatus,
} from "@rlpapp/shared/estoque/requests";
import type { ComponentProps } from "react";

import { Badge } from "@/components/ui/badge";

const VARIANT: Record<
  InventoryRequestDisplayStatus,
  ComponentProps<typeof Badge>["variant"]
> = {
  pending: "warning",
  approved: "default",
  partially_sent: "warning",
  rejected: "destructive",
  cancelled: "secondary",
  fulfilled: "success",
  closed_short: "secondary",
};

/** Status do pedido de material, com o que falta enviar à vista. */
export function InventoryRequestBadge({
  request,
}: {
  request: Parameters<typeof inventoryRequestDisplayStatus>[0];
}) {
  const status = inventoryRequestDisplayStatus(request);
  return (
    <Badge variant={VARIANT[status]}>
      {INVENTORY_REQUEST_STATUS_LABELS[status]}
    </Badge>
  );
}
