import { can } from "@rlpapp/shared/auth/permissions";
import {
  canOpenScreen,
  getScreen,
  type ScreenKey,
  type ScreenUser,
} from "@rlpapp/shared/auth/screens";

import { PROFILE_TABS, type MainTab, type Profile } from "@/lib/profile-tabs";

// ---------------------------------------------------------------------------
// O que a pessoa abre no app, pelo mapa de telas
// (`@rlpapp/shared/auth/screens`, o mesmo do menu do web). O perfil escolhe as
// abas principais; a permissão tira as que a pessoa não abre, e as áreas
// liberadas fora do perfil vão para "Outros acessos", na aba Mais.
// ---------------------------------------------------------------------------

/** Áreas do escritório que têm aba, com as telas de cada uma. */
const AREA_SCREENS = {
  obras: ["engenharia.obras"],
  engenharia: [
    "engenharia.equipamentos",
    "engenharia.etiquetas",
    "engenharia.registros",
    "engenharia.contratos",
    "engenharia.medicoes",
    "backoffice.clientes",
    "backoffice.empreiteiros",
    "configuracoes.usuarios",
  ],
  compras: [
    "compras.painel",
    "compras.materiais",
    "compras.fornecedores",
    "compras.precos",
    "compras.revisao",
  ],
  estoque: ["estoque.central", "estoque.movimentacoes", "estoque.pedidos", "estoque.cadastro"],
  rh: ["rh.funcionarios", "rh.folha", "rh.ponto"],
} as const satisfies Partial<Record<MainTab, readonly ScreenKey[]>>;

export type OfficeArea = keyof typeof AREA_SCREENS;

const OFFICE_AREAS = Object.keys(AREA_SCREENS) as OfficeArea[];

function isOfficeArea(tab: MainTab): tab is OfficeArea {
  return tab in AREA_SCREENS;
}

export function opensScreen(user: ScreenUser | null | undefined, key: ScreenKey): boolean {
  return canOpenScreen(user, key, "native");
}

export function opensArea(user: ScreenUser | null | undefined, area: OfficeArea): boolean {
  return AREA_SCREENS[area].some((key) => opensScreen(user, key));
}

/** Lê o catálogo de Compras (materiais e preços) sem ter a área. */
export function consultsPurchasing(user: ScreenUser | null | undefined): boolean {
  return !can(user, "compras.read");
}

/** Tela de entrada da área: a primeira que a pessoa abre. */
export function areaPath(user: ScreenUser, area: OfficeArea): string {
  if (area === "engenharia") return "/(tabs)/engenharia";
  // Em consulta, o que interessa são os materiais, e não o painel da área.
  if (area === "compras" && consultsPurchasing(user)) return "/(tabs)/compras/materiais";
  const first = AREA_SCREENS[area].find((key) => opensScreen(user, key));
  return getScreen(first ?? AREA_SCREENS[area][0]).native!.path;
}

/** Abas da barra principal. O técnico com áreas do escritório volta ao campo pela primeira. */
export function mainTabs(user: ScreenUser, profile: Profile): MainTab[] {
  if (profile === "cliente") return [];
  if (profile === "tecnico") {
    return ["index", ...OFFICE_AREAS.filter((area) => opensArea(user, area))];
  }
  return PROFILE_TABS[profile].filter((tab) => !isOfficeArea(tab) || opensArea(user, tab));
}

/** Áreas liberadas para a pessoa que não têm aba no perfil dela. */
export function otherAreas(user: ScreenUser, profile: Profile): OfficeArea[] {
  if (profile === "cliente") return [];
  const tabs = profile === "tecnico" ? [] : mainTabs(user, profile);
  // A aba Áreas (diretoria) já leva a todas elas.
  if (tabs.includes("areas")) return [];
  return OFFICE_AREAS.filter((area) => !tabs.includes(area) && opensArea(user, area));
}
