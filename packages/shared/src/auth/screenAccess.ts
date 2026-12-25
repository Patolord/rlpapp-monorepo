import type { Permission } from "./permissions";

// O vocabulário do mapa de telas (`screens.ts`): seções, plataformas e quem abre.

/** Seções do mapa, na ordem em que aparecem nos menus. */
export const SCREEN_AREAS = [
  { key: "diretoria", label: "Diretoria" },
  { key: "engenharia", label: "Engenharia" },
  { key: "obra", label: "Dentro da obra" },
  { key: "atendimentos", label: "WhatsApp" },
  { key: "orcamentos", label: "Orçamentos" },
  { key: "compras", label: "Compras" },
  { key: "estoque", label: "Estoque" },
  { key: "financeiro", label: "Financeiro" },
  { key: "rh", label: "Recursos Humanos" },
  { key: "backoffice", label: "Backoffice" },
  { key: "takeoff", label: "App Takeoff" },
  { key: "campo", label: "Campo" },
  { key: "portal", label: "Portal do cliente" },
  { key: "configuracoes", label: "Configurações" },
  { key: "conta", label: "Minha conta" },
] as const;

export type ScreenArea = (typeof SCREEN_AREAS)[number]["key"];

export type ScreenPlatform = "web" | "native";

export const SCREEN_PLATFORM_LABELS: Record<ScreenPlatform, string> = {
  web: "Web",
  native: "Celular",
};

/** Telas que não dependem de permissão, e sim de quem é a pessoa. */
export type ScreenAudience =
  | "todos"
  | "equipe"
  | "funcionarios"
  | "campo"
  | "diretoria"
  | "engenheiro"
  | "portal";

export const SCREEN_AUDIENCE_LABELS: Record<ScreenAudience, string> = {
  todos: "Todos os usuários",
  equipe: "Equipe interna",
  funcionarios: "Todos, menos clientes",
  campo: "Técnicos de campo",
  diretoria: "Diretoria",
  engenheiro: "Engenheiros, nas obras em que são responsáveis",
  portal: "Clientes, diretoria e administração",
};

/** Quem abre: qualquer uma das permissões, ou um público. */
export type ScreenAccess = readonly Permission[] | ScreenAudience;

type ScreenPlace = {
  /** Rota da tela, como no nome do arquivo (`$obraSlug`, `[projectId]`). */
  path: string;
  /** Rotas de detalhe que fazem parte da mesma tela. */
  details?: readonly string[];
  /** Só quando esta plataforma pede algo diferente de `access`. */
  access?: ScreenAccess;
  /** Exigido além do acesso, quando a página só carrega com isto também. */
  also?: ScreenAccess;
  /** Tem de estar no menu lateral de alguma área do web (`lib/web-areas.ts`). */
  menu?: boolean;
  /** Ativo no menu só no endereço exato, e não nas páginas abaixo dele. */
  exact?: boolean;
};

export type Screen = {
  key: string;
  label: string;
  area: ScreenArea;
  access: ScreenAccess;
  web?: ScreenPlace;
  native?: ScreenPlace;
};
