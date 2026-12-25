import { distanceMeters } from "@upcraft/ponto/punch";
import type { Doc } from "../../_generated/dataModel";

/**
 * Sugestão de cerca do ponto para a obra que ainda não tem uma: o centro é a
 * posição da obra no mapa (o endereço localizado ou o pin marcado à mão). Só
 * vira cerca quando uma pessoa confere e salva.
 */

/** Cobre o canteiro e o erro comum do GPS do celular entre prédios. */
export const SUGGESTED_RADIUS_METERS = 150;

export type GeofenceSuggestion = {
  latitude: number;
  longitude: number;
  radiusMeters: number;
  /** De onde veio o centro: o pin marcado à mão ou o endereço da obra. */
  source: "manual" | "geocoded";
  /** O endereço foi achado só até a rua: o centro precisa ser ajustado no mapa. */
  approximate: boolean;
};

/** Obra concluída não recebe mais marcação: não vale a pena sugerir. */
export function suggestGeofence(project: Doc<"projects">): GeofenceSuggestion | null {
  const { location } = project;
  if (!location || project.geofence || project.archivedAt || project.status === "completed") {
    return null;
  }
  return {
    latitude: location.latitude,
    longitude: location.longitude,
    radiusMeters: SUGGESTED_RADIUS_METERS,
    source: location.source,
    approximate: location.source === "geocoded" && location.approximate === true,
  };
}

type Area = { latitude: number; longitude: number; radiusMeters: number };

/**
 * As outras obras com cerca cujo centro cai dentro desta área. A marcação conta
 * só para a de centro mais próximo, então a mesma obra cadastrada duas vezes
 * dividiria os dias da equipe entre os dois cadastros.
 */
export function overlappingWorksites(
  area: Area,
  projectId: Doc<"projects">["_id"],
  projects: readonly Doc<"projects">[]
): string[] {
  return projects
    .filter(
      ({ _id, archivedAt, geofence }) =>
        _id !== projectId &&
        !archivedAt &&
        geofence !== undefined &&
        distanceMeters(area.latitude, area.longitude, geofence.latitude, geofence.longitude) <=
          Math.max(area.radiusMeters, geofence.radiusMeters)
    )
    .map((project) => project.name);
}
