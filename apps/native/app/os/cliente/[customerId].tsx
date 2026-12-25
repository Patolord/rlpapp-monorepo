import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";
import { useLocalSearchParams } from "expo-router";

import { CustomerView } from "@/components/ordens-servico/customer-view";

export default function CustomerScreen() {
  const { customerId } = useLocalSearchParams<{ customerId: string }>();
  return <CustomerView customerId={customerId as Id<"customers">} />;
}
