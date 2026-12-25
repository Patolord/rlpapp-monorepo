import { api } from "@rlpapp/backend/convex/_generated/api";
import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";
import { useNavigate } from "@tanstack/react-router";
import { useMutation } from "convex/react";
import { toast } from "sonner";

import { getErrorMessage } from "@/lib/errors";

/** Abre um orçamento de reparo da visita e leva a pessoa até ele. */
export function useCreateQuote() {
  const create = useMutation(api.repairQuotes.create);
  const navigate = useNavigate();
  return async (orderId: Id<"serviceOrders">) => {
    try {
      const quoteId = await create({ orderId });
      await navigate({ to: "/engenharia/orcamentos-reparo/$quoteId", params: { quoteId } });
    } catch (error) {
      toast.error(getErrorMessage(error, "Não foi possível abrir o orçamento"));
    }
  };
}
