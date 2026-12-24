import { api } from "@rlpapp/backend/convex/_generated/api";
import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";
import { expandTakeoffItems } from "@rlpapp/shared/takeoff/takeoffItemRows";
import { useQuery } from "convex/react";
import { useMemo, useState } from "react";

/** Orçamento com os itens remontados da resposta enxuta; o frescor é o da abertura da tela. */
export function useTakeoffDetail(takeoffId: Id<"takeoffs"> | null) {
  const [now] = useState(() => Date.now());
  const lean = useQuery(api.takeoffs.getLean, takeoffId ? { takeoffId } : "skip");
  return useMemo(
    () =>
      lean && { takeoff: lean.takeoff, items: expandTakeoffItems(lean, now) },
    [lean, now]
  );
}

export type TakeoffDetail = NonNullable<ReturnType<typeof useTakeoffDetail>>;
export type TakeoffDetailItem = TakeoffDetail["items"][number];
