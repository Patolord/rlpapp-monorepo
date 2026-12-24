import { derivedTable } from "../../lib/derivedTable";

/**
 * O fato é `status`: "Desligado" é a ficha arquivada, e a data e o autor do
 * arquivamento saem dele. Voltar a outro status desfaz os dois.
 */
export const employeeRecords = derivedTable<"employees", "archivedAt" | "archivedByUserId">(
  "employees",
  {
    factsOf: (stored) => (stored.archivedAt ? { status: "terminated" } : {}),
    derive: ({ status, updatedByUserId }, previous) =>
      status === "terminated"
        ? {
            archivedAt: previous?.archivedAt ?? Date.now(),
            archivedByUserId: previous?.archivedAt ? previous.archivedByUserId : updatedByUserId,
          }
        : { archivedAt: undefined, archivedByUserId: undefined },
  }
);
