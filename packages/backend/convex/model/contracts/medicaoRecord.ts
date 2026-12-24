import { derivedTable } from "../../lib/derivedTable";

/**
 * Os fatos são a aprovação (`approvedAt`), o pagamento (`paidAt`) e o
 * recebimento (`receivedAt`, `receivedCents`); o status sai deles. Uma medição
 * aprovada com recebimento está paga, por qualquer caminho.
 */
export const medicaoRecords = derivedTable<"medicoes", "status">("medicoes", {
  // As datas acompanham o status desde sempre; a falta de uma não rebaixa a medição.
  factsOf: (stored) => ({
    approvedAt:
      stored.status === "rascunho" ? undefined : (stored.approvedAt ?? stored.createdAt),
    paidAt:
      stored.status === "paga"
        ? (stored.paidAt ?? stored.receivedAt ?? stored.createdAt)
        : undefined,
  }),
  derive: ({ approvedAt, paidAt, receivedAt, receivedCents }) => {
    if (approvedAt === undefined) return { status: "rascunho" };
    if (paidAt === undefined && receivedAt === undefined && receivedCents === undefined) {
      return { status: "aprovada" };
    }
    return { status: "paga", paidAt: paidAt ?? receivedAt ?? Date.now() };
  },
});
