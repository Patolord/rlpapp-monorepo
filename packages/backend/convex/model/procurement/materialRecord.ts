import type { Doc } from "../../_generated/dataModel";
import { derivedTable } from "../../lib/derivedTable";

export type MaterialStatus = NonNullable<Doc<"materials">["status"]>;

/**
 * Situação do material. Linhas antigas não têm `status`, e algumas foram
 * arquivadas em só um dos campos: qualquer um dos dois arquiva.
 */
export function materialStatusOf(
  material: Pick<Doc<"materials">, "active" | "status">
): MaterialStatus {
  if (!material.active || material.status === "archived") return "archived";
  return material.status === "draft" ? "draft" : "active";
}

/** O fato é `status`; `active`, que os índices das buscas usam, sai dele. */
export const materialRecords = derivedTable<"materials", "active">("materials", {
  factsOf: (stored) => ({ status: materialStatusOf(stored) }),
  derive: ({ status }) => ({ active: status !== "archived" }),
});
