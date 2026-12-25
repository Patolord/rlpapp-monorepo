import type { NotificationTarget } from "@rlpapp/backend/notifications";
import { can } from "@rlpapp/shared/auth/permissions";
import type { Href } from "expo-router";
import {
  Banknote,
  Bell,
  Building2,
  ClipboardCheck,
  Clock,
  Cpu,
  MessagesSquare,
  Package,
  Ruler,
  Wrench,
  ShoppingCart,
  type LucideIcon,
} from "lucide-react-native";

import { WEB_URL, openUrl } from "@/lib/links";
import type { CurrentUser, Profile } from "@/lib/profile";

// ---------------------------------------------------------------------------
// Avisos do app no lado do celular (A2: claude/rlpapp-native-notificacoes.md):
// categorias por perfil (§4), para onde cada aviso leva (A3 §5, decisão 46) e
// agrupamento da central por dia (§3).
// ---------------------------------------------------------------------------

export type NotificationCategory =
  | "pedidos"
  | "aprovacoes"
  | "obras_documentos"
  | "equipamentos"
  | "compras_estoque"
  | "ponto"
  | "medicoes"
  | "ordens_servico"
  | "atendimentos"
  | "financeiro"
  | "andamento";

export const CATEGORY_META: Record<NotificationCategory, { label: string; description: string; icon: LucideIcon }> = {
  pedidos: { label: "Pedidos de material", description: "Pedido novo, aprovado, recusado e enviado", icon: Package },
  aprovacoes: { label: "Aprovações de estoque", description: "Envio que quebra regra e a decisão do engenheiro", icon: ClipboardCheck },
  obras_documentos: { label: "Obras e documentos", description: "Nova obra na sua lista e documento novo", icon: Building2 },
  equipamentos: { label: "Equipamentos", description: "Equipamento com erro e prazos vencidos", icon: Cpu },
  compras_estoque: { label: "Compras e estoque", description: "Fila de revisão, orçamento do Takeoff, estoque baixo e conferência das OCs", icon: ShoppingCart },
  ponto: { label: "Ponto", description: "Lembrete de marcar a entrada e a saída", icon: Clock },
  medicoes: { label: "Medições", description: "Medição aprovada ou paga (só na central)", icon: Ruler },
  ordens_servico: { label: "Ordens de serviço", description: "OS designada, mensagem na conversa, pendência deixada na visita e orçamento de reparo", icon: Wrench },
  atendimentos: { label: "Atendimentos", description: "Atendimento com protocolo recebido, com prazo vencido ou encerrado", icon: MessagesSquare },
  financeiro: { label: "Caixa", description: "Semana apertada nos próximos 90 dias e saldo desatualizado", icon: Banknote },
  andamento: { label: "Andamento da obra", description: "Resumo semanal", icon: Bell },
};

/** Categorias com push que cada perfil recebe (A2 §4). Medições não têm push. */
export const PROFILE_CATEGORIES: Record<Profile, NotificationCategory[]> = {
  tecnico: ["pedidos", "obras_documentos"],
  engenharia: ["pedidos", "aprovacoes", "equipamentos"],
  estoque: ["pedidos", "aprovacoes", "compras_estoque"],
  compras: ["compras_estoque"],
  rh: ["ponto"],
  diretoria: [],
  sem_area: [],
  cliente: [],
};

/**
 * Categorias com push da pessoa: as do perfil e as que dependem do acesso dela,
 * os lembretes do ponto para quem bate ponto (`ponto.registrar`) e as ordens de
 * serviço para quem as atende ou acompanha (`ordens.campo`, `ordens.read`) e os
 * atendimentos para quem pode ser responsável por um (`atendimentos.write`) e o
 * caixa para quem o vê (`caixa.read`).
 */
export function pushCategoriesFor(profile: Profile, user: CurrentUser): NotificationCategory[] {
  const categories = new Set(PROFILE_CATEGORIES[profile]);
  if (can(user, "ordens.campo") || can(user, "ordens.read")) categories.add("ordens_servico");
  if (can(user, "atendimentos.write")) categories.add("atendimentos");
  if (can(user, "caixa.read")) categories.add("financeiro");
  if (can(user, "ponto.registrar")) categories.add("ponto");
  return [...categories];
}

/** Quem tem sino (decisão 36: o cliente não tem nesta versão). */
export function hasBell(profile: Profile): boolean {
  return profile !== "cliente";
}

export const UNAVAILABLE_HREF = "/notificacoes/indisponivel" as Href;

/**
 * Avisos cujo destino só existe no web (ex.: a conferência semanal das OCs,
 * que abre Compras → Ordens de compra na fila de `params.fila`): o endereço a
 * abrir no navegador. `null` para os que abrem uma tela do app.
 */
export function webUrlForNotification(target: string, params: Record<string, string> | null): string | null {
  switch (target as NotificationTarget) {
    case "ordens_compra": {
      const fila = params?.fila;
      return `${WEB_URL}/compras/ordens${fila ? `?fila=${encodeURIComponent(fila)}` : ""}`;
    }
    case "atendimento":
      return `${WEB_URL}/atendimentos${params?.caseId ? `?atendimento=${encodeURIComponent(params.caseId)}` : ""}`;
    case "preventivas":
      return `${WEB_URL}/engenharia/preventivas${params?.fila ? `?fila=${encodeURIComponent(params.fila)}` : ""}`;
    case "pedidos_clientes":
      return `${WEB_URL}/engenharia/paginas-clientes?aba=pedidos`;
    case "caixa":
      return `${WEB_URL}/financeiro/caixa`;
    case "orcamento_reparo":
      return `${WEB_URL}/engenharia/orcamentos-reparo${params?.quoteId ? `/${encodeURIComponent(params.quoteId)}` : ""}`;
    default:
      return null;
  }
}

/**
 * Abre o destino do aviso tocado (na central ou no push): a página do web
 * para os avisos só do web, a tela do app para os demais e, sem destino,
 * "Este item não está mais disponível".
 */
export function openNotificationTarget(
  router: { push: (href: Href) => void },
  target: string,
  params: Record<string, string> | null,
  profile: Profile | null
): void {
  const webUrl = webUrlForNotification(target, params);
  if (webUrl) {
    openUrl(webUrl);
    return;
  }
  const href = profile ? hrefForNotification(target, params, profile) : null;
  router.push(href ?? UNAVAILABLE_HREF);
}

/**
 * Tela que o aviso abre, dentro da aba do perfil (A3 §5). `null` quando falta
 * o que abrir: a central mostra "Este item não está mais disponível".
 */
export function hrefForNotification(
  target: string,
  params: Record<string, string> | null,
  profile: Profile
): Href | null {
  const p = params ?? {};
  const projectId = p.projectId;
  const field = profile === "tecnico";
  const known = target as NotificationTarget;
  switch (known) {
    case "pedido":
      if (profile === "estoque" || profile === "diretoria") return "/(tabs)/estoque/requisicoes" as Href;
      return projectId ? (`/obra/${projectId}/estoque?aba=pedidos` as Href) : ("/(tabs)/estoque/requisicoes" as Href);
    case "estoque_obra":
      if (!projectId) return null;
      return (field ? `/campo/obra/${projectId}/estoque` : `/obra/${projectId}/estoque`) as Href;
    case "aprovacao":
      return (p.documentId ? `/aprovacoes?documentId=${p.documentId}` : "/aprovacoes") as Href;
    case "movimentacao":
      return (p.documentId ? `/(tabs)/estoque/movimentacoes?documentId=${p.documentId}` : "/(tabs)/estoque/movimentacoes") as Href;
    case "obra":
      if (!projectId) return null;
      return (field ? `/campo/obra/${projectId}` : `/obra/${projectId}`) as Href;
    case "documentos":
      if (!projectId) return null;
      return (field ? `/campo/obra/${projectId}/documentos` : `/obra/${projectId}`) as Href;
    case "equipamento":
      if (p.token) {
        return (field && projectId
          ? `/campo/obra/${projectId}/equipamento/${p.token}`
          : `/equipamento/${p.token}`) as Href;
      }
      return projectId ? (`/obra/${projectId}/predio` as Href) : null;
    case "predio_atraso":
      return projectId ? (`/obra/${projectId}/predio?filtro=atraso` as Href) : null;
    case "revisao_precos":
      return "/(tabs)/compras/fila-revisao" as Href;
    case "takeoff":
      return p.takeoffId ? (`/takeoff/${p.takeoffId}` as Href) : projectId ? (`/obra/${projectId}/orcamento` as Href) : ("/(tabs)/compras" as Href);
    case "estoque_repor":
      return "/(tabs)/estoque?filtro=repor" as Href;
    case "medicao":
      return projectId ? (`/obra/${projectId}/medicoes` as Href) : null;
    case "ordem_servico":
      return p.orderId ? (`/os/${p.orderId}` as Href) : null;
    case "ponto":
      // Lembrete de marcar o ponto: abre a marcação na aba Ponto.
      if (profile === "cliente") return null;
      return (field ? "/campo/ponto" : "/(tabs)/ponto") as Href;
    case "ordens_compra":
    case "atendimento":
    case "preventivas":
    case "pedidos_clientes":
    case "caixa":
    case "orcamento_reparo":
      // Só no web (webUrlForNotification).
      return null;
    default:
      // Destino novo no backend não compila até ganhar um caso aqui; o de um
      // servidor mais novo que o app instalado cai no "não disponível".
      known satisfies never;
      return null;
  }
}

// ---------------------------------------------------------------------------
// Datas da central
// ---------------------------------------------------------------------------

export type DayGroup = "Hoje" | "Ontem" | "Esta semana" | "Antes";

function startOfDay(ts: number): number {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

export function dayGroupOf(createdAt: number, now: number): DayGroup {
  const today = startOfDay(now);
  const day = startOfDay(createdAt);
  const diffDays = Math.round((today - day) / 86_400_000);
  if (diffDays <= 0) return "Hoje";
  if (diffDays === 1) return "Ontem";
  if (diffDays < 7) return "Esta semana";
  return "Antes";
}

export function groupByDay<T extends { createdAt: number }>(items: T[], now: number): { title: DayGroup; data: T[] }[] {
  const order: DayGroup[] = ["Hoje", "Ontem", "Esta semana", "Antes"];
  const map = new Map<DayGroup, T[]>();
  for (const item of items) {
    const g = dayGroupOf(item.createdAt, now);
    map.set(g, [...(map.get(g) ?? []), item]);
  }
  return order.filter((g) => map.has(g)).map((g) => ({ title: g, data: map.get(g) ?? [] }));
}

/** "14:05" hoje e ontem; "seg 14:05" na semana; "03/11" antes. */
export function timeLabel(createdAt: number, now: number): string {
  const d = new Date(createdAt);
  const hhmm = d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
  const group = dayGroupOf(createdAt, now);
  if (group === "Hoje" || group === "Ontem") return hhmm;
  if (group === "Esta semana") {
    return `${d.toLocaleDateString("pt-BR", { weekday: "short" }).replace(".", "")} ${hhmm}`;
  }
  return d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });
}

export function badgeLabel(count: number): string {
  return count > 9 ? "9+" : String(count);
}
