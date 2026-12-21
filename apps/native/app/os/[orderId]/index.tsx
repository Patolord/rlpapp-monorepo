import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";
import { useLocalSearchParams } from "expo-router";

import { OrderView } from "@/components/ordens-servico/order-view";

export default function OrderScreen() {
  const { orderId } = useLocalSearchParams<{ orderId: string }>();
  return <OrderView orderId={orderId as Id<"serviceOrders">} />;
}
