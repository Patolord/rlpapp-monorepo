import type { Doc } from "../../_generated/dataModel";

// O material guarda dois campos do mesmo fato: `status` (rascunho, ativo,
// arquivado) e `active`, que os índices das buscas usam. Quem grava passa por
// `materialStatusFields`; quem lê, por `materialStatusOf`.

export type MaterialStatus = NonNullable<Doc<"materials">["status"]>;

/** Os dois campos em acordo: só o arquivado fica fora das buscas. */
export function materialStatusFields(status: MaterialStatus): {
  status: MaterialStatus;
  active: boolean;
} {
  return { status, active: status !== "archived" };
}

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
