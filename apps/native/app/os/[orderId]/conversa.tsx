import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";
import { useLocalSearchParams } from "expo-router";

import { OrderChat } from "@/components/ordens-servico/order-chat";

export default function OrderChatScreen() {
  const { orderId } = useLocalSearchParams<{ orderId: string }>();
  return <OrderChat orderId={orderId as Id<"serviceOrders">} />;
}
