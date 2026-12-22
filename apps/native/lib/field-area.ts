import { can, type Permission } from "@rlpapp/shared/auth/permissions";

// ---------------------------------------------------------------------------
// Áreas do app do técnico: Manutenção (visitas do dia) e Obra (a obra em que a
// pessoa está). Cada uma tem a própria tela inicial e as próprias abas. Quem
// atende ordens de serviço (`ordens.campo`) entra em Manutenção e pode trocar
// para Obra em Mais; os demais só têm a área de Obra.
// ---------------------------------------------------------------------------

export type FieldArea = "manutencao" | "obra";

export const FIELD_AREA_LABEL: Record<FieldArea, string> = {
  manutencao: "Manutenção",
  obra: "Obra",
};

/** Entrada de cada área. `/campo` é a tela inicial da Obra. */
export const FIELD_AREA_PATH: Record<FieldArea, string> = {
  manutencao: "/campo/hoje",
  obra: "/campo",
};

type AreaUser = { permissions: readonly Permission[] };

/** Áreas que a pessoa abre; a primeira é a de quem nunca escolheu. */
export function fieldAreas(user: AreaUser): FieldArea[] {
  return can(user, "ordens.campo") ? ["manutencao", "obra"] : ["obra"];
}

/** A última área escolhida no aparelho, enquanto a pessoa ainda a tiver. */
export function resolveFieldArea(user: AreaUser, saved: string | null): FieldArea {
  const areas = fieldAreas(user);
  return areas.find((area) => area === saved) ?? areas[0];
}
