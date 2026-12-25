import type { Infer } from "convex/values";
import { internal } from "../../_generated/api";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { hasPermission, hasRole, isAdmin, type Permission, type Role } from "../../lib/rbac";
import type { notificationCategory } from "../../schema/notifications";

// ---------------------------------------------------------------------------
// Avisos do app (A2: claude/rlpapp-native-notificacoes.md). `notify` grava uma
// linha por pessoa (o sino) e agenda o push pelo Expo para quem tem aparelho.
// Roda dentro da mesma mutation do evento: se a mutation falha, nada é avisado.
// Regras: quem fez a ação não é avisado; inativos ficam de fora; nada de valor
// em dinheiro no texto do push (decisão 39).
// ---------------------------------------------------------------------------

export type NotificationCategory = Infer<typeof notificationCategory>;

/** Códigos do catálogo da A2 (N1–N17), os lembretes do ponto (N18–N19) e as ordens de serviço (N20–N22). */
export type NotificationKind =
  | "N1"
  | "N2a"
  | "N2b"
  | "N3"
  | "N4"
  | "N5"
  | "N6"
  | "N7"
  | "N8"
  | "N9"
  | "N9b"
  | "N10"
  | "N11"
  | "N12"
  | "N13"
  | "N16"
  // Ponto: lembrete de entrada (N18) e de saída (N19).
  | "N18"
  | "N19"
  // Ordem de serviço: designada ou cancelada (N20), mensagem (N21), pendência (N22).
  | "N20"
  | "N21"
  | "N22"
  // Compras: conferência semanal das ordens de compra (segunda de manhã).
  | "N23"
  // Atendimento com protocolo: recebido (N24), prazo vencido (N25), encerrado (N26).
  | "N24"
  | "N25"
  | "N26"
  // Manutenção: conferência semanal (atrasadas, sem técnico, contratos a renovar).
  | "N27"
  // Caixa: conferência semanal (semana apertada, saldo desatualizado).
  | "N28"
  // Manutenção: pedido feito pelo cliente na página dele.
  | "N29"
  // Orçamento de reparo: a preparar, aprovado ou recusado pelo cliente.
  | "N30";

/** Destinos que o app sabe abrir (A3 §5). */
export type NotificationTarget =
  | "pedido"
  | "estoque_obra"
  | "aprovacao"
  | "movimentacao"
  | "obra"
  | "documentos"
  | "equipamento"
  | "predio_atraso"
  | "revisao_precos"
  | "takeoff"
  | "estoque_repor"
  | "medicao"
  | "ponto"
  | "ordem_servico"
  // Só no web: Compras → Ordens de compra (`params.fila` = a fila da tela).
  | "ordens_compra"
  // Só no web: Atendimentos, aberto em `params.caseId`.
  | "atendimento"
  // Só no web: Manutenção → Preventivas (`params.fila` = a aba da tela).
  | "preventivas"
  // Só no web: Manutenção → Páginas dos clientes, na aba de pedidos.
  | "pedidos_clientes"
  // Só no web: Financeiro → Caixa.
  | "caixa"
  // Só no web: Manutenção → Orçamentos de reparo, aberto em `params.quoteId`.
  | "orcamento_reparo";

export type NotificationInput = {
  kind: NotificationKind;
  category: NotificationCategory;
  title: string;
  body: string;
  /** Destino no app (`NotificationTarget`), resolvido pelo app por perfil. */
  target: NotificationTarget;
  params?: Record<string, string>;
  projectId?: Id<"projects">;
  /** false = só no sino, sem push (ex.: Atenção, medições). Padrão: true. */
  push?: boolean;
};

export const NOTIFICATION_RETENTION_DAYS = 60;
const TITLE_MAX = 60;
/** Teto de leitura de usuários ativos por aviso (a empresa tem dezenas). */
const MAX_ACTIVE_USERS = 1000;
const BODY_MAX = 160;

function clip(text: string, max: number): string {
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean;
}

export function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/**
 * Grava o aviso para cada destinatário e agenda o push. Devolve quantas
 * pessoas foram avisadas.
 */
export async function notify(
  ctx: MutationCtx,
  recipients: Iterable<Id<"users"> | null | undefined>,
  input: NotificationInput,
  options: { actorId?: Id<"users"> } = {}
): Promise<number> {
  const unique = new Set<Id<"users">>();
  for (const id of recipients) {
    if (id && id !== options.actorId) unique.add(id);
  }
  if (unique.size === 0) return 0;

  const wantsPush = input.push !== false;
  const now = Date.now();
  const title = clip(input.title, TITLE_MAX);
  const body = clip(input.body, BODY_MAX);
  const toPush: Id<"notifications">[] = [];
  let count = 0;

  for (const userId of unique) {
    const user = await ctx.db.get("users", userId);
    if (!user || !user.isActive) continue;
    const hasDevice = wantsPush ? await hasActiveToken(ctx, userId) : false;
    const id = await ctx.db.insert("notifications", {
      userId,
      kind: input.kind,
      category: input.category,
      title,
      body,
      projectId: input.projectId,
      target: input.target,
      params: input.params,
      push: wantsPush,
      createdAt: now,
      pushStatus: hasDevice ? "queued" : "skipped",
    });
    if (hasDevice) toPush.push(id);
    count += 1;
  }

  if (toPush.length > 0) {
    await ctx.scheduler.runAfter(0, internal.push.send, { ids: toPush });
  }
  return count;
}

async function hasActiveToken(ctx: QueryCtx, userId: Id<"users">): Promise<boolean> {
  const tokens = await ctx.db
    .query("pushTokens")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .take(20);
  return tokens.some((t) => t.disabledAt === undefined);
}

// ---------------------------------------------------------------------------
// Quem recebe
// ---------------------------------------------------------------------------

async function activeUsers(ctx: QueryCtx): Promise<Doc<"users">[]> {
  return await ctx.db
    .query("users")
    .withIndex("by_active", (q) => q.eq("isActive", true))
    .take(MAX_ACTIVE_USERS);
}

/** Usuários ativos com um dos acessos (`users.roles`) informados. */
export async function activeUsersWithRole(
  ctx: QueryCtx,
  ...roles: [Role, ...Role[]]
): Promise<Id<"users">[]> {
  const users = await activeUsers(ctx);
  return users.filter((u) => roles.some((role) => hasRole(u, role))).map((u) => u._id);
}

/**
 * Usuários ativos com a permissão efetiva: a dos acessos, com os ajustes
 * individuais (concedidas e retiradas) já aplicados.
 */
export async function activeUsersWithPermission(
  ctx: QueryCtx,
  permission: Permission
): Promise<Id<"users">[]> {
  const users = await activeUsers(ctx);
  return users.filter((u) => hasPermission(u, permission)).map((u) => u._id);
}

/** Diretoria e administradores ativos. */
export async function activeAdmins(ctx: QueryCtx): Promise<Id<"users">[]> {
  const users = await activeUsers(ctx);
  return users.filter((u) => isAdmin(u)).map((u) => u._id);
}

/**
 * Quem decide pela engenharia numa obra: o responsável; sem responsável, quem
 * tem acesso de engenharia.
 */
export async function engineeringDeciders(
  ctx: QueryCtx,
  project: Doc<"projects">
): Promise<Id<"users">[]> {
  if (project.responsibleId) return [project.responsibleId];
  return await activeUsersWithRole(ctx, "engenharia", "engenheiro");
}
