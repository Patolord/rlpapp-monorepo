import {
  SCREEN_AREAS,
  getScreen,
  screensFor,
  type ScreenKey,
  type ScreenUser,
} from "@rlpapp/shared/auth/screens";

import { screenAtPath } from "@/lib/screen-at-path";

/**
 * Áreas do web: cada uma tem a página inicial e o menu dela, feitos para um tipo
 * de trabalho. A diretoria acompanha, a engenharia toca as obras e o escritório
 * trabalha nos módulos (compras, estoque, RH...). A área muda o que está à mão,
 * não o acesso: as telas de cada menu continuam saindo das permissões da pessoa.
 */
export const WEB_AREAS = ["diretoria", "engenharia", "escritorio"] as const;

export type WebArea = (typeof WEB_AREAS)[number];

export const WEB_AREA_LABELS: Record<WebArea, string> = {
  diretoria: "Diretoria",
  engenharia: "Engenharia",
  escritorio: "Escritório",
};

export const WEB_AREA_DESCRIPTIONS: Record<WebArea, string> = {
  diretoria: "Indicadores, equipe e decisões",
  engenharia: "Obras, equipes, mapa e visitas",
  escritorio: "Compras, estoque, RH e cadastros",
};

export const WEB_AREA_HOMES = {
  diretoria: "/app",
  engenharia: "/engenharia",
  escritorio: "/conta",
} as const satisfies Record<WebArea, string>;

export type WebMenuItem = { key: ScreenKey; label: string; to: string; exact: boolean };

/** Grupo do menu; o primeiro de cada área pode vir sem título. */
export type WebMenuGroup = { key: string; label: string | null; items: WebMenuItem[] };

/** Tela do menu, com outro nome quando o do mapa não diz bastante nesta área. */
type MenuEntry = ScreenKey | { key: ScreenKey; label: string };
type MenuPlan = readonly { key: string; label: string | null; screens: readonly MenuEntry[] }[];

const ACCOUNT_GROUP = {
  key: "conta",
  label: "Minha conta",
  screens: ["conta.inicio", "conta.agentes"],
} as const satisfies MenuPlan[number];

const DIRETORIA_MENU: MenuPlan = [
  {
    key: "agora",
    label: null,
    screens: [
      { key: "diretoria.painel", label: "Painel" },
      { key: "rh.ponto", label: "Equipe e ponto" },
      "engenharia.mapa",
    ],
  },
  {
    key: "obras",
    label: "Obras",
    screens: ["engenharia.obras", "engenharia.contratos", "engenharia.medicoes"],
  },
  {
    key: "dinheiro",
    label: "Compras e custos",
    screens: [
      "financeiro.caixa",
      "engenharia.resultados",
      "compras.ordens",
      "orcamentos.quadro",
      "orcamentos.propostas",
      "rh.folha",
    ],
  },
  {
    key: "administracao",
    label: "Administração",
    screens: ["configuracoes.usuarios", "configuracoes.telas"],
  },
];

const MAINTENANCE_SCREENS = [
  "engenharia.ordens",
  "engenharia.locais",
  "engenharia.preventivas",
  "engenharia.orcamentosReparo",
  "engenharia.pmoc",
  "engenharia.paginas_clientes",
] as const satisfies readonly ScreenKey[];

const ENGENHARIA_MENU: MenuPlan = [
  {
    key: "obras",
    label: null,
    screens: [
      { key: "engenharia.inicio", label: "Início" },
      "engenharia.obras",
      "engenharia.equipes",
      "engenharia.mapa",
    ],
  },
  {
    key: "manutencao",
    label: "Manutenção",
    screens: MAINTENANCE_SCREENS,
  },
  {
    key: "contratos",
    label: "Contratos e custos",
    screens: [
      "engenharia.contratos",
      "engenharia.medicoes",
      "engenharia.resultados",
      "orcamentos.quadro",
      "orcamentos.propostas",
      "compras.ordens",
    ],
  },
  {
    key: "apoio",
    label: "Apoio",
    screens: [
      "atendimentos.conversas",
      "estoque.central",
      "estoque.movimentacoes",
      "backoffice.clientes",
      "backoffice.empreiteiros",
    ],
  },
  {
    key: "takeoff",
    label: "App Takeoff",
    screens: ["takeoff.app", "takeoff.dutos", "takeoff.vrf", "takeoff.gerais", "takeoff.ia"],
  },
  {
    key: "configuracoes",
    label: "Configurações",
    screens: ["configuracoes.usuarios", "configuracoes.telas", "configuracoes.privacidade"],
  },
  ACCOUNT_GROUP,
];

/**
 * O escritório vê os módulos do mapa de telas; diretoria e engenharia têm as
 * próprias áreas. Quem cuida da manutenção sem ver obras não tem a área de
 * Engenharia: a manutenção dele fica aqui.
 */
function escritorioMenu(user: ScreenUser): MenuPlan {
  const screens = screensFor(user, "web").filter((screen) => screen.web?.menu);
  const modules = SCREEN_AREAS.filter(
    ({ key }) => key !== "diretoria" && key !== "engenharia"
  ).map(({ key, label }) => ({
    key: key as string,
    label: label as string,
    screens: screens.filter((screen) => screen.area === key).map((screen) => screen.key),
  }));
  if (screens.some((screen) => screen.key === "engenharia.inicio")) return modules;
  return [
    { key: "manutencao", label: "Manutenção", screens: [...MAINTENANCE_SCREENS] },
    ...modules,
  ];
}

function menuPlan(area: WebArea, user: ScreenUser): MenuPlan {
  if (area === "diretoria") return DIRETORIA_MENU;
  if (area === "engenharia") return ENGENHARIA_MENU;
  return escritorioMenu(user);
}

/** Menu lateral da área, só com as telas que a pessoa abre. */
export function webMenu(area: WebArea, user: ScreenUser | null | undefined): WebMenuGroup[] {
  if (!user) return [];
  const allowed = new Set(screensFor(user, "web").map((screen) => screen.key));
  return menuPlan(area, user)
    .map((group) => ({
      key: group.key,
      label: group.label,
      items: group.screens.flatMap((entry) => {
        const { key, label } = typeof entry === "string" ? { key: entry, label: null } : entry;
        const screen = getScreen(key);
        if (!allowed.has(key) || !screen.web) return [];
        return [
          {
            key,
            label: label ?? screen.label,
            to: screen.web.path,
            exact: screen.web.exact ?? false,
          },
        ];
      }),
    }))
    .filter((group) => group.items.length > 0);
}

function menuKeys(area: WebArea, user: ScreenUser): Set<ScreenKey> {
  return new Set(webMenu(area, user).flatMap((group) => group.items.map((item) => item.key)));
}

/**
 * Áreas que a pessoa usa. O Escritório só aparece para quem tem nele alguma tela
 * que as outras áreas dela não mostram: o engenheiro comum fica só com a
 * Engenharia, sem ter o que trocar.
 */
export function webAreasFor(user: ScreenUser): WebArea[] {
  const areas: WebArea[] = [];
  const covered = new Set<ScreenKey>(ACCOUNT_GROUP.screens);
  if (user.homeArea === null) areas.push("diretoria");
  if (menuKeys("engenharia", user).has("engenharia.inicio")) areas.push("engenharia");
  for (const area of areas) for (const key of menuKeys(area, user)) covered.add(key);
  const hasOwnModules = [...menuKeys("escritorio", user)].some((key) => !covered.has(key));
  if (areas.length === 0 || hasOwnModules) areas.push("escritorio");
  return areas;
}

/** Área de quem ainda não escolheu nenhuma. */
function defaultArea(user: ScreenUser, areas: readonly WebArea[]): WebArea {
  if (user.homeArea === null || user.homeArea === "engenharia") return areas[0]!;
  return areas.includes("escritorio") ? "escritorio" : areas[0]!;
}

/** Tela do menu que responde pelo endereço; as abas da obra ficam em Obras. */
function menuScreenAt(path: string): ScreenKey | null {
  const screen = screenAtPath(path);
  if (!screen) return null;
  return screen.area === "obra" ? "engenharia.obras" : screen.key;
}

/**
 * Área em que a pessoa está: a da página inicial em que entrou; senão, a última
 * que usou. Um link que leva a uma tela fora do menu dessa área passa para a
 * área que tem a tela, para o menu mostrar sempre onde a pessoa está.
 */
export function resolveWebArea(
  user: ScreenUser,
  path: string,
  remembered: string | null
): WebArea {
  const areas = webAreasFor(user);
  const page = path.length > 1 ? path.replace(/\/+$/, "") : path;
  const home = areas.find((area) => WEB_AREA_HOMES[area] === page);
  if (home) return home;
  const current = areas.find((area) => area === remembered) ?? defaultArea(user, areas);
  const screen = menuScreenAt(page);
  if (!screen || menuKeys(current, user).has(screen)) return current;
  return areas.find((area) => menuKeys(area, user).has(screen)) ?? current;
}
