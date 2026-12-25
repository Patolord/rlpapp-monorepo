import type { api } from "@rlpapp/backend/convex/_generated/api";
import type { FunctionReturnType } from "convex/server";

export type Worksite = FunctionReturnType<typeof api.timeClock.listWorksites>[number];

/**
 * As obras com cerca sugerida, na ordem de conferir: em andamento antes das
 * demais e, em cada grupo, as de endereço exato antes das que só têm a rua.
 */
export function geofenceReviewQueue(worksites: readonly Worksite[]): Worksite[] {
  const rank = (worksite: Worksite) =>
    (worksite.status === "in_progress" ? 0 : 2) + (worksite.suggestion?.approximate ? 1 : 0);
  return worksites
    .filter((worksite) => worksite.suggestion !== null)
    .sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name, "pt-BR"));
}

/** Por que a obra ainda não tem cerca nem sugestão; `null` quando tem uma das duas. */
export function missingGeofenceReason(worksite: Worksite): string | null {
  if (worksite.geofence || worksite.suggestion) return null;
  if (worksite.status === "completed") return "obra concluída";
  return worksite.address ? "endereço não localizado" : "sem endereço";
}

/** O que conferir antes de salvar a cerca de uma obra. */
export function geofenceNotes(worksite: Worksite): string[] {
  const notes: string[] = [];
  if (worksite.suggestion) {
    notes.push(
      worksite.suggestion.source === "manual"
        ? "Centro sugerido pelo pin marcado à mão no mapa."
        : worksite.suggestion.approximate
          ? "O endereço foi achado só até a rua: clique no mapa no lugar exato da obra."
          : "Centro sugerido pelo endereço: confira no mapa antes de salvar."
    );
  }
  if (worksite.overlaps.length > 0) {
    notes.push(
      `No mesmo lugar que ${worksite.overlaps.join(", ")}: cada marcação conta só para a obra de centro mais próximo. Se for a mesma obra cadastrada duas vezes, deixe a cerca em uma só.`
    );
  }
  return notes;
}
