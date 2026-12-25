import {
  ADMIN_ROLES,
  can,
  type HomeArea,
  type Permission,
  type Role,
} from "./permissions";

/**
 * Mapa de telas: a lista única das telas do web e do app do celular, com quem
 * abre cada uma. Os menus dos dois apps e a página Configurações → Telas e
 * acessos saem daqui, para que a mesma permissão mostre a mesma tela nos dois.
 *
 * É navegação, não autorização: quem barra continua sendo o backend
 * (`packages/backend/convex/lib/rbac.ts`).
 *
 * Tela nova entra aqui com o arquivo de rota dela. Os testes de rotas
 * (`apps/web/src/lib/screen-routes.test.ts` e
 * `apps/native/lib/screen-routes.test.ts`) falham se um arquivo de rota não
 * estiver na lista, ou se a lista citar uma rota que não existe.
 */

/** Seções do mapa, na ordem em que aparecem nos menus. */
export const SCREEN_AREAS = [
  { key: "diretoria", label: "Diretoria" },
  { key: "engenharia", label: "Engenharia" },
  { key: "obra", label: "Dentro da obra" },
  { key: "atendimentos", label: "WhatsApp" },
  { key: "orcamentos", label: "Orçamentos" },
  { key: "compras", label: "Compras" },
  { key: "estoque", label: "Estoque" },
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

const OBRA = "/engenharia/obras/$obraSlug";
const CAMPO = "/qr-operador/obras/$obraSlug";
const CAMPO_APP = "/campo/(obras,servicos)/obra/[projectId]";

export const SCREENS = [
  // Diretoria
  {
    key: "diretoria.painel",
    label: "Painel da diretoria",
    area: "diretoria",
    access: "diretoria",
    web: { path: "/app", menu: true },
  },

  // Engenharia
  {
    key: "engenharia.inicio",
    label: "Início da engenharia",
    area: "engenharia",
    access: ["obras.read"],
    web: { path: "/engenharia", menu: true, exact: true },
  },
  {
    key: "engenharia.equipes",
    label: "Equipes",
    area: "engenharia",
    access: ["obras.read"],
    web: { path: "/engenharia/equipes", menu: true },
  },
  {
    key: "engenharia.obras",
    label: "Obras",
    area: "engenharia",
    access: ["obras.read"],
    web: { path: "/engenharia/obras", menu: true },
    // No celular, Compras e Estoque veem na mesma aba o estoque das obras.
    native: { path: "/(tabs)/obras", access: ["obras.read", "estoque.read"] },
  },
  {
    key: "engenharia.mapa",
    label: "Mapa",
    area: "engenharia",
    access: ["obras.read"],
    web: { path: "/mapa", menu: true },
  },
  {
    key: "engenharia.contratos",
    label: "Contratos",
    area: "engenharia",
    access: ["contratos.read"],
    web: { path: "/engenharia/contratos", menu: true },
    native: { path: "/(tabs)/engenharia/contratos" },
  },
  {
    key: "engenharia.medicoes",
    label: "Medições",
    area: "engenharia",
    access: ["medicoes.read"],
    web: { path: "/engenharia/medicoes", menu: true },
    native: { path: "/(tabs)/engenharia/medicoes" },
  },
  {
    key: "engenharia.resultados",
    label: "Resultado das obras",
    area: "engenharia",
    access: ["resultado.read"],
    web: { path: "/engenharia/resultados", menu: true },
  },
  {
    key: "engenharia.ordens",
    label: "Ordens de serviço",
    area: "engenharia",
    access: ["ordens.read"],
    web: {
      path: "/engenharia/ordens-servico",
      details: ["/engenharia/ordens-servico/$orderId"],
      menu: true,
    },
  },
  {
    key: "engenharia.formularios",
    label: "Formulários das OS",
    area: "engenharia",
    access: ["ordens.read"],
    web: { path: "/engenharia/ordens-servico/formularios" },
  },
  {
    key: "engenharia.locais",
    label: "Locais",
    area: "engenharia",
    access: ["ordens.read"],
    web: {
      path: "/engenharia/locais",
      details: ["/engenharia/locais/$siteId"],
      menu: true,
    },
  },
  {
    key: "engenharia.preventivas",
    label: "Preventivas",
    area: "engenharia",
    access: ["ordens.read"],
    web: { path: "/engenharia/preventivas", menu: true },
  },
  {
    key: "engenharia.pmoc",
    label: "PMOC",
    area: "engenharia",
    access: ["ordens.read"],
    web: {
      path: "/engenharia/pmoc",
      details: ["/engenharia/pmoc/$planId", "/engenharia/pmoc/$planId/relatorio"],
      menu: true,
    },
  },
  {
    key: "engenharia.equipamentos",
    label: "Equipamentos",
    area: "engenharia",
    access: ["obras.read"],
    web: { path: "/engenharia/qr/$token", details: ["/engenharia/equipamento/$id"] },
    native: {
      path: "/(tabs)/engenharia/equipamentos",
      details: ["/equipamento-eng/[id]"],
      // `equipment.list` só responde à equipe interna.
      also: "equipe",
    },
  },
  {
    key: "engenharia.etiquetas",
    label: "Etiquetas QR",
    area: "engenharia",
    access: ["obras.read"],
    native: { path: "/(tabs)/engenharia/qr-codes", details: ["/lote/[batchId]"] },
  },
  {
    key: "engenharia.registros",
    label: "Meus registros",
    area: "engenharia",
    access: ["obras.read"],
    native: { path: "/(tabs)/engenharia/registro" },
  },
  {
    key: "engenharia.aprovacoes",
    label: "Aprovações de estoque",
    area: "engenharia",
    access: "engenheiro",
    native: { path: "/aprovacoes" },
  },

  // Dentro da obra (abas). No web, a página da obra só carrega com `obras.read`.
  {
    key: "obra.hub",
    label: "Hub",
    area: "obra",
    access: ["obras.read"],
    web: { path: OBRA, details: [`${OBRA}/imprimir`] },
    native: { path: "/obra/[projectId]" },
  },
  {
    key: "obra.predio",
    label: "Prédio",
    area: "obra",
    access: ["obras.read"],
    web: { path: `${OBRA}/predio` },
    native: { path: "/obra/[projectId]/predio" },
  },
  {
    key: "obra.orcamento",
    label: "Orçamento",
    area: "obra",
    access: ["suprimentos.read"],
    web: { path: `${OBRA}/orcamento`, also: ["obras.read"] },
    native: { path: "/obra/[projectId]/orcamento", details: ["/takeoff/[takeoffId]"] },
  },
  {
    key: "obra.contratos",
    label: "Contratos",
    area: "obra",
    access: ["contratos.read"],
    web: { path: `${OBRA}/contratos` },
    native: { path: "/obra/[projectId]/contratos" },
  },
  {
    key: "obra.medicoes",
    label: "Medições",
    area: "obra",
    access: ["medicoes.read"],
    web: { path: `${OBRA}/medicoes` },
    native: { path: "/obra/[projectId]/medicoes" },
  },
  {
    key: "obra.resultado",
    label: "Resultado",
    area: "obra",
    access: ["resultado.read"],
    web: { path: `${OBRA}/resultado` },
  },
  {
    key: "obra.compras",
    label: "Compras",
    area: "obra",
    // OCs (compras ou contratos) e takeoffs (suprimentos).
    access: ["compras.read", "contratos.read", "suprimentos.read"],
    web: { path: `${OBRA}/compras`, also: ["obras.read"] },
  },
  {
    key: "obra.estoque",
    label: "Estoque",
    area: "obra",
    access: ["estoque.read"],
    web: { path: `${OBRA}/estoque`, also: ["obras.read"] },
    native: { path: "/obra/[projectId]/estoque" },
  },
  {
    key: "obra.documentos",
    label: "Documentos",
    area: "obra",
    access: ["documentos.read"],
    web: { path: `${OBRA}/documentos` },
    native: { path: "/obra/[projectId]/documentos" },
  },
  {
    key: "obra.servicos",
    label: "Serviços",
    area: "obra",
    access: ["servicos.read"],
    web: { path: `${OBRA}/servicos` },
  },
  {
    key: "obra.qr",
    label: "QR Codes",
    area: "obra",
    access: ["obras.read"],
    web: { path: `${OBRA}/qr-codes` },
    native: { path: "/obra/[projectId]/qr-codes" },
  },
  {
    key: "obra.assistente",
    label: "Assistente IA",
    area: "obra",
    access: ["assistente.use"],
    web: { path: `${OBRA}/assistente` },
    native: { path: "/obra/[projectId]/assistente" },
  },

  // WhatsApp e orçamentos
  {
    key: "atendimentos.conversas",
    label: "Atendimentos",
    area: "atendimentos",
    access: ["atendimentos.read"],
    web: { path: "/atendimentos", menu: true },
  },
  {
    key: "orcamentos.quadro",
    label: "Quadro de orçamentos",
    area: "orcamentos",
    access: ["orcamentos.quadro.read"],
    web: { path: "/orcamentos", menu: true, exact: true },
  },
  {
    key: "orcamentos.propostas",
    label: "Propostas",
    area: "orcamentos",
    access: ["contratos.read"],
    web: {
      path: "/orcamentos/propostas",
      menu: true,
      details: ["/orcamentos/propostas/$takeoffId"],
    },
  },

  // Compras. No celular, quem lê o catálogo (engenharia) consulta materiais,
  // fornecedores e preços sem abrir a área de Compras; no web, ainda não.
  {
    key: "compras.painel",
    label: "Painel",
    area: "compras",
    access: ["compras.read"],
    web: { path: "/compras", menu: true, exact: true },
    native: { path: "/(tabs)/compras", access: ["suprimentos.read"] },
  },
  {
    key: "compras.ordens",
    label: "Ordens de compra",
    area: "compras",
    // Quem vê contratos lê as OCs sem ter a área de Compras (`ordensCompraQuery`).
    access: ["compras.read", "contratos.read"],
    web: { path: "/compras/ordens", menu: true },
  },
  {
    key: "compras.materiais",
    label: "Materiais",
    area: "compras",
    access: ["compras.read"],
    web: {
      path: "/compras/materiais",
      details: ["/compras/historico/$materialId"],
      menu: true,
    },
    native: { path: "/(tabs)/compras/materiais", access: ["suprimentos.read"] },
  },
  {
    key: "compras.fornecedores",
    label: "Fornecedores",
    area: "compras",
    access: ["compras.read"],
    web: { path: "/compras/fornecedores", menu: true },
    native: { path: "/(tabs)/compras/fornecedores", access: ["suprimentos.read"] },
  },
  {
    key: "compras.takeoffs",
    label: "Takeoffs",
    area: "compras",
    access: ["compras.read"],
    web: { path: "/compras/takeoffs", menu: true },
  },
  {
    key: "compras.cotacoes",
    label: "Cotações",
    area: "compras",
    access: ["compras.read"],
    web: { path: "/compras/cotacoes", details: ["/compras/cotacoes/$semana"], menu: true },
  },
  {
    key: "compras.precos",
    label: "Eventos de Preço",
    area: "compras",
    access: ["compras.read"],
    web: { path: "/compras/eventos-preco", menu: true },
    native: { path: "/(tabs)/compras/eventos-preco", access: ["suprimentos.read"] },
  },
  {
    key: "compras.revisao",
    label: "Fila de Revisão",
    area: "compras",
    access: ["compras.read"],
    web: { path: "/compras/fila-revisao", menu: true },
    native: { path: "/(tabs)/compras/fila-revisao" },
  },

  // Estoque
  {
    key: "estoque.central",
    label: "Estoque central",
    area: "estoque",
    access: ["estoque.read"],
    web: { path: "/estoque", menu: true, exact: true },
    // Sem o central, o app mostra só movimentações e pedidos das obras.
    native: { path: "/(tabs)/estoque", access: ["estoque.central.read"] },
  },
  {
    key: "estoque.movimentacoes",
    label: "Nova movimentação",
    area: "estoque",
    access: ["estoque.read"],
    web: { path: "/estoque/movimentacao", menu: true },
    native: { path: "/(tabs)/estoque/movimentacoes" },
  },
  {
    key: "estoque.pedidos",
    label: "Pedidos de material",
    area: "estoque",
    access: ["estoque.read"],
    native: { path: "/(tabs)/estoque/requisicoes" },
  },
  {
    key: "estoque.cadastro",
    label: "Cadastro em campo",
    area: "estoque",
    access: ["estoque.cadastro"],
    native: { path: "/(tabs)/estoque/cadastro" },
  },
  {
    key: "estoque.etiquetas",
    label: "Etiquetas de prateleira",
    area: "estoque",
    access: ["estoque.central.read"],
    web: { path: "/estoque/etiquetas", menu: true },
  },

  // Recursos Humanos
  {
    key: "rh.folha",
    label: "Folha de pagamento",
    area: "rh",
    access: ["rh.folha.read"],
    web: { path: "/rh/folha", menu: true },
    native: { path: "/(tabs)/rh/folha" },
  },
  {
    key: "rh.funcionarios",
    label: "Funcionários",
    area: "rh",
    access: ["rh.funcionarios.read"],
    web: { path: "/rh/funcionarios", menu: true },
    native: { path: "/(tabs)/rh", details: ["/funcionario/[employeeId]"] },
  },
  {
    key: "rh.ponto",
    label: "Ponto",
    area: "rh",
    access: ["rh.ponto.read"],
    web: {
      path: "/rh/ponto",
      details: [
        "/rh/ponto/dia",
        "/rh/ponto/mensal",
        "/rh/ponto/espelho",
        "/rh/ponto/horarios",
        "/rh/ponto/configuracoes",
      ],
      menu: true,
    },
    native: {
      path: "/(tabs)/rh/ponto",
      details: ["/ponto-equipe/pessoas", "/ponto-equipe/cercas", "/ponto-equipe/configurar"],
    },
  },

  // Backoffice
  {
    key: "backoffice.clientes",
    label: "Clientes",
    area: "backoffice",
    access: ["cadastros.read"],
    web: { path: "/backoffice/clientes", menu: true },
    native: { path: "/(tabs)/engenharia/clientes" },
  },
  {
    key: "backoffice.empreiteiros",
    label: "Empreiteiros",
    area: "backoffice",
    access: ["cadastros.read"],
    web: { path: "/backoffice/empreiteiros", menu: true },
    native: { path: "/(tabs)/engenharia/empreiteiros" },
  },

  // App Takeoff. O que se edita aqui reflete no app desktop de todos os
  // usuários na próxima atualização do catálogo.
  {
    key: "takeoff.app",
    label: "Takeoff Web",
    area: "takeoff",
    access: ["takeoff.use"],
    web: { path: "/takeoff/app", details: ["/takeoff/app/$workspaceId"], menu: true },
  },
  {
    key: "takeoff.dutos",
    label: "Dutos",
    area: "takeoff",
    access: ["takeoff.config"],
    web: { path: "/takeoff/dutos", menu: true },
  },
  {
    key: "takeoff.vrf",
    label: "VRF",
    area: "takeoff",
    access: ["takeoff.config"],
    web: { path: "/takeoff/vrf", menu: true },
  },
  {
    key: "takeoff.gerais",
    label: "Gerais e presets",
    area: "takeoff",
    access: ["takeoff.config"],
    web: { path: "/takeoff/gerais", menu: true },
  },
  {
    key: "takeoff.ia",
    label: "IA",
    area: "takeoff",
    access: ["takeoff.config"],
    web: { path: "/takeoff/ia", menu: true },
  },

  // Campo
  {
    key: "campo.obras",
    label: "Obras do técnico",
    area: "campo",
    access: "campo",
    web: {
      path: "/qr-operador",
      details: [
        CAMPO,
        `${CAMPO}/documentos`,
        `${CAMPO}/escanear`,
        `${CAMPO}/estoque`,
        `${CAMPO}/etiqueta/$token`,
        `${CAMPO}/etiquetas`,
        `${CAMPO}/registros`,
      ],
    },
    native: {
      path: "/campo/(obras)",
      details: [
        "/campo/(obras)/minhas-obras",
        "/campo/(servicos)/servicos",
        CAMPO_APP,
        `${CAMPO_APP}/disciplina/[disciplineId]`,
        `${CAMPO_APP}/documentos`,
        `${CAMPO_APP}/equipamento/[token]`,
        `${CAMPO_APP}/equipe`,
        `${CAMPO_APP}/estoque`,
        `${CAMPO_APP}/etiquetas`,
        `${CAMPO_APP}/registros`,
        `${CAMPO_APP}/scanner`,
        `${CAMPO_APP}/servico`,
        `${CAMPO_APP}/servicos`,
      ],
    },
  },
  {
    key: "campo.outras",
    label: "Outras obras",
    area: "campo",
    access: "campo",
    web: { path: "/qr-operador/outras-obras" },
    native: { path: "/campo/(obras)/outras-obras" },
  },
  {
    key: "campo.ordens",
    label: "Minhas ordens de serviço",
    area: "campo",
    access: ["ordens.campo"],
    native: {
      path: "/os",
      details: [
        "/campo/hoje",
        "/campo/os",
        "/os/nova",
        "/os/cliente/[customerId]",
        "/os/[orderId]",
        "/os/[orderId]/conversa",
        "/os/visita/[clientId]",
        "/os/visita/[clientId]/equipamento/[equipmentId]",
      ],
    },
  },
  {
    key: "campo.escanear",
    label: "Escanear etiqueta",
    area: "campo",
    access: "funcionarios",
    web: { path: "/q/$token", access: "todos" },
    native: { path: "/scanner", details: ["/campo/escanear", "/equipamento/[token]"] },
  },
  {
    key: "campo.pendentes",
    label: "Pendentes de envio",
    area: "campo",
    access: "campo",
    web: { path: "/qr-operador/pendentes" },
    native: { path: "/campo/pendentes", details: ["/pendentes"] },
  },
  {
    key: "campo.registros",
    label: "Meus registros de campo",
    area: "campo",
    access: "campo",
    web: { path: "/meus-registros" },
    native: { path: "/campo/(obras)/meus-registros" },
  },

  // Portal do cliente
  {
    key: "portal.obras",
    label: "Portal do cliente",
    area: "portal",
    access: "portal",
    web: { path: "/portal", details: ["/portal/$projectId"] },
    native: { path: "/(tabs)/portal", details: ["/portal-projeto/[projectId]"] },
  },

  // Configurações
  {
    key: "configuracoes.usuarios",
    label: "Usuários",
    area: "configuracoes",
    access: ["admin.manage"],
    web: { path: "/configuracoes/usuarios", menu: true },
    native: { path: "/(tabs)/engenharia/usuarios" },
  },
  {
    key: "configuracoes.telas",
    label: "Telas e acessos",
    area: "configuracoes",
    access: ["admin.manage"],
    web: { path: "/configuracoes/telas", menu: true },
  },
  {
    key: "configuracoes.privacidade",
    label: "Política de Privacidade",
    area: "configuracoes",
    access: ["obras.read", "compras.read", "admin.manage"],
    web: { path: "/configuracoes/politica-privacidade", menu: true },
  },

  // Minha conta
  {
    key: "conta.inicio",
    label: "Início",
    area: "conta",
    access: "todos",
    web: { path: "/conta", menu: true, exact: true },
    // O conteúdo muda com o perfil; o cliente abre direto no portal.
    native: { path: "/(tabs)", access: "funcionarios" },
  },
  {
    key: "conta.agentes",
    label: "Agentes (MCP)",
    area: "conta",
    access: "equipe",
    web: { path: "/conta/agentes", menu: true },
  },
  {
    key: "conta.ponto",
    label: "Meu ponto",
    area: "conta",
    // A aba aparece para todos; marcar exige `ponto.registrar`.
    access: "funcionarios",
    native: {
      path: "/(tabs)/ponto",
      details: ["/campo/ponto", "/minhas-marcacoes", "/espelho-ponto"],
    },
  },
  {
    key: "conta.notificacoes",
    label: "Notificações",
    area: "conta",
    access: "funcionarios",
    native: {
      path: "/notificacoes",
      details: ["/notificacoes/preferencias", "/notificacoes/indisponivel"],
    },
  },
  {
    key: "conta.mais",
    label: "Mais",
    area: "conta",
    access: "todos",
    native: { path: "/(tabs)/mais", details: ["/campo/mais", "/campo/conta"] },
  },
] as const satisfies readonly Screen[];

export type ScreenKey = (typeof SCREENS)[number]["key"];

const ALL_SCREENS: readonly Screen[] = SCREENS;
const SCREENS_BY_KEY = new Map(ALL_SCREENS.map((screen) => [screen.key, screen]));

export function getScreen(key: ScreenKey): Screen {
  return SCREENS_BY_KEY.get(key)!;
}

/** O que o mapa lê do usuário (`users.getCurrentUser` já devolve assim). */
export type ScreenUser = {
  permissions: readonly Permission[];
  roles: readonly Role[];
  isStaff: boolean;
  homeArea: HomeArea;
};

/** O que abre a tela na plataforma, ou `null` se ela não existe ali. */
export function screenAccess(screen: Screen, platform: ScreenPlatform): ScreenAccess | null {
  const place = screen[platform];
  return place ? (place.access ?? screen.access) : null;
}

function isInAudience(user: ScreenUser, audience: ScreenAudience): boolean {
  switch (audience) {
    case "todos":
      return true;
    case "equipe":
      return user.isStaff;
    case "funcionarios":
      return user.isStaff || !user.roles.includes("client");
    case "campo":
      return user.homeArea === "qr-operador";
    case "diretoria":
      return user.homeArea === null;
    case "engenheiro":
      return user.roles.includes("engenheiro");
    case "portal":
      return user.roles.some((role) => role === "client" || ADMIN_ROLES.includes(role));
  }
}

function meets(user: ScreenUser, access: ScreenAccess): boolean {
  return typeof access === "string" ? isInAudience(user, access) : can(user, ...access);
}

/** A pessoa abre a tela nesta plataforma? Sem usuário (carregando), não. */
export function canOpenScreen(
  user: ScreenUser | null | undefined,
  key: ScreenKey,
  platform: ScreenPlatform
): boolean {
  if (!user) return false;
  const screen = getScreen(key);
  const access = screenAccess(screen, platform);
  if (access === null || !meets(user, access)) return false;
  const also = screen[platform]?.also;
  return also === undefined || meets(user, also);
}

/** Telas que a pessoa abre na plataforma, na ordem do mapa. */
export function screensFor(
  user: ScreenUser | null | undefined,
  platform: ScreenPlatform
): (Screen & { key: ScreenKey })[] {
  return SCREENS.filter((screen) => canOpenScreen(user, screen.key, platform));
}
