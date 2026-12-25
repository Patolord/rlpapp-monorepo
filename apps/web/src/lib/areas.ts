import { can, type Permission } from "@rlpapp/shared/auth/permissions";
import { canOpenScreen, type ScreenUser } from "@rlpapp/shared/auth/screens";

import { screenAtPath } from "@/lib/screen-at-path";

// "backoffice", "configuracoes" e "takeoff" não são departamentos de usuário:
// backoffice é a área de cadastros compartilhados (clientes, empreiteiros),
// liberada para quem tem engenharia; configuracoes é a administração
// (usuários, política de privacidade) e takeoff é a configuração do app
// desktop RLP Takeoff (kits), ambas liberadas para engenharia e compras.
// "orcamentos" é o quadro de orçamentos, aberto para engenharia e para quem
// tem só o acesso ao app desktop (orçamentistas), sem passar pelas obras.
export type DepartmentArea =
  | "rh"
  | "engenharia"
  | "compras"
  | "estoque"
  | "backoffice"
  | "configuracoes"
  | "takeoff"
  | "orcamentos"
  | "atendimentos"
  | "financeiro";

/**
 * Permissões (qualquer uma) que abrem cada área do dashboard. Espelha o que
 * as funções do backend de cada módulo exigem; quem nega continua sendo o
 * backend. A sidebar sai do mapa de telas (`lib/web-areas.ts`). Dentro de cada
 * área, as páginas de uma funcionalidade específica usam `PermissionGate`.
 */
export const AREA_PERMISSIONS: Record<DepartmentArea, Permission[]> = {
  // Folha e ponto dependem de rh.funcionarios.read (PERMISSION_DEPENDENCIES).
  rh: ["rh.funcionarios.read"],
  // A manutenção (OS, locais, preventivas e PMOC) mora em /engenharia, mas não
  // depende de ver obras: as páginas dela abrem por `canOpenPage`.
  engenharia: ["obras.read"],
  compras: ["compras.read"],
  // Estoque permite leitura compartilhada com Compras e Engenharia; as ações
  // continuam protegidas por permissões específicas no backend.
  estoque: ["estoque.read"],
  // Backoffice: clientes e empreiteiros.
  backoffice: ["cadastros.read"],
  // Configurações: engenharia ou compras (política de privacidade, lista de
  // usuários) e quem administra usuários, mesmo que por ajuste individual; a
  // página de usuários ainda exige admin.manage para editar.
  configuracoes: ["obras.read", "compras.read", "admin.manage"],
  // App Takeoff: versão web (takeoff.use) e configuração de dutos, VRF, gerais e IA (takeoff.config).
  takeoff: ["takeoff.use", "takeoff.config"],
  // Quadro de orçamentos e a conferência com as pastas da TRELLO.
  orcamentos: ["orcamentos.quadro.read"],
  // WhatsApp / Atendimentos (Chatwoot).
  atendimentos: ["atendimentos.read"],
  // Caixa: só a diretoria, ou quem recebeu a permissão.
  financeiro: ["caixa.read"],
};

/**
 * A página abre para o usuário pelo mapa de telas, mesmo sem a permissão da
 * área? Ex.: Compras → Ordens de compra abre para quem vê contratos sem ter a
 * área de Compras. Vale a página e as subpáginas dela.
 */
export function canOpenPage(user: ScreenUser | null | undefined, path: string): boolean {
  const screen = screenAtPath(path);
  return !!screen && canOpenScreen(user, screen.key, "web");
}

/** Caminho de entrada de cada área (a primeira página dela). */
export const AREA_PATHS: Record<DepartmentArea, string> = {
  engenharia: "/engenharia",
  compras: "/compras",
  estoque: "/estoque",
  rh: "/rh",
  backoffice: "/backoffice",
  configuracoes: "/configuracoes",
  takeoff: "/takeoff/dutos",
  orcamentos: "/orcamentos",
  atendimentos: "/atendimentos",
  financeiro: "/financeiro/caixa",
};

const OFFICE_AREAS = ["engenharia", "estoque", "compras", "rh", "backoffice"] as const;

/**
 * Primeira área do escritório que o usuário abre, para quem entra pelo app de
 * campo mas recebeu alguma funcionalidade do escritório (ex.: técnico com
 * medições). `null` se não abre nenhuma.
 */
export function firstOfficeArea(
  user: { permissions: readonly Permission[] } | null | undefined
): (typeof OFFICE_AREAS)[number] | null {
  return OFFICE_AREAS.find((area) => can(user, ...AREA_PERMISSIONS[area])) ?? null;
}

/**
 * Página que todo usuário logado abre, qualquer que seja o acesso: início
 * pessoal com as áreas liberadas para ele. É o destino quando nenhuma área
 * do dashboard abre (ex.: quem só tem o acesso ao app desktop RLP Takeoff).
 */
export const UNIVERSAL_HOME_PATH = "/conta";

/**
 * Para onde o usuário vai ao entrar (e quando abre uma área sem acesso).
 * Parte da área inicial calculada pelo backend (`homeArea`), mas só a usa se
 * o usuário de fato abre essa área; senão, a primeira área que as
 * permissões abrem e, por fim, o início pessoal, que sempre abre.
 */
export function resolveHomePath(user: ScreenUser): string {
  if (user.homeArea === "qr-operador") return "/qr-operador";
  if (user.homeArea === null) return "/app";
  if (can(user, ...AREA_PERMISSIONS[user.homeArea])) {
    return AREA_PATHS[user.homeArea];
  }
  const office = firstOfficeArea(user);
  if (office) return AREA_PATHS[office];
  if (can(user, ...AREA_PERMISSIONS.orcamentos)) return AREA_PATHS.orcamentos;
  if (can(user, ...AREA_PERMISSIONS.atendimentos)) return AREA_PATHS.atendimentos;
  if (can(user, ...AREA_PERMISSIONS.financeiro)) return AREA_PATHS.financeiro;
  if (can(user, "ordens.read")) return "/engenharia/ordens-servico";
  if (can(user, "takeoff.config")) return AREA_PATHS.takeoff;
  if (can(user, "takeoff.use")) return "/takeoff/app";
  if (!user.isStaff && user.roles.includes("client")) return "/portal";
  return UNIVERSAL_HOME_PATH;
}
