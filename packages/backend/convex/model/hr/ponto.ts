/**
 * Ponto (RH): a ligação do app com o componente REP-P da UpCraftCrew
 * (`@upcraft/ponto`, registrado em `convex.config.ts`). O componente guarda
 * as marcações, a ARP, os dias, os horários e os arquivos fiscais; o app
 * autentica, confere as permissões e informa quem é a pessoa (o espelho
 * `people.sync`), as obras com cerca e a foto (que fica no armazenamento do app).
 *
 * As mutations do componente devolvem os efeitos para o app: a linha de
 * auditoria (gravada aqui no log do app) e os dias recalculados (aqui a
 * localização em serviço de quem saiu do serviço é encerrada).
 */

import { sharesLocationWhen } from "@rlpapp/shared/rh/liveLocation";
import { toBrtDateKey } from "@upcraft/ponto/brt";
import { Ponto, type Actor, type EffectfulMutation } from "@upcraft/ponto/client";
import type { FunctionArgs, FunctionReturnType } from "convex/server";
import { components } from "../../_generated/api";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { logAudit } from "../../lib/audit";
import { getUserByIdentity } from "../../lib/auth";
import { ruleViolation } from "../../lib/domainErrors";
import { hasPermission } from "../../lib/rbac";

type Ctx = QueryCtx | MutationCtx;

/**
 * Durante a cópia dos registros antigos para o componente (README, "4.1
 * Ponto"), as gravações são recusadas. A mensagem fala em "conexão" de
 * propósito: o app de ponto guarda a marcação no aparelho e reenvia sozinho.
 */
export const PONTO_MAINTENANCE_MESSAGE =
  "Sem conexão com o REP-P: manutenção em andamento. A marcação fica guardada no aparelho e é enviada sozinha depois.";

export const ponto = new Ponto<MutationCtx>(components.ponto, {
  onAudit: async (ctx, entry) => {
    if (!entry.actor) return;
    const user = await ctx.db.get("users", entry.actor.userId as Id<"users">);
    if (!user) return;
    const { actor: _actor, ...params } = entry;
    await logAudit(ctx, user, params);
  },
  onDayChange: async (ctx, change) => {
    // Saiu do serviço hoje (saída, almoço): a posição guardada some na hora.
    if (change.date === toBrtDateKey(Date.now()) && !sharesLocationWhen(change.status)) {
      await clearLiveLocation(ctx, change.userId as Id<"users">);
    }
  },
});

/** Quem fez a operação, para o componente. */
export function actorOf(user: Doc<"users">): Actor {
  return { userId: user._id, name: user.name };
}

/** Apaga a última posição guardada da pessoa (localização em serviço). */
export async function clearLiveLocation(ctx: MutationCtx, userId: Id<"users">): Promise<void> {
  const rows = await ctx.db
    .query("clockLiveLocations")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .take(10);
  for (const row of rows) await ctx.db.delete("clockLiveLocations", row._id);
}

// ---------------------------------------------------------------------------
// Virada para o componente
// ---------------------------------------------------------------------------

/**
 * O componente pode gravar? Antes da importação dos registros antigos ele está
 * vazio: gravar ali recomeçaria o NSR em 1. Então, enquanto existir o contador
 * antigo (`timeClockCounters` do app) e o componente não tiver virado a chave
 * (`live`), nada grava. Instalação nova (sem contador antigo) grava direto.
 */
export async function pontoWritable(ctx: Ctx): Promise<boolean> {
  const { status } = await ctx.runQuery(components.ponto.migration.status, {});
  if (status === "live") return true;
  if (status === "importing") return false;
  return (await ctx.db.query("timeClockCounters").first()) === null;
}

/**
 * Grava pelo componente (recusa na manutenção) e repassa os efeitos ao app.
 * Com `about`, atualiza antes o espelho dessa pessoa (`refreshClockPerson`).
 */
export async function mutatePonto<F extends EffectfulMutation>(
  ctx: MutationCtx,
  fn: F,
  args: FunctionArgs<F>,
  about?: { person: string; actor: Doc<"users"> | null }
): Promise<FunctionReturnType<F>["value"]> {
  if (!(await pontoWritable(ctx))) throw ruleViolation(PONTO_MAINTENANCE_MESSAGE);
  if (about) await refreshClockPerson(ctx, about.actor, about.person);
  return await ponto.mutate(ctx, fn, args);
}

// ---------------------------------------------------------------------------
// Pessoas e obras (dados do app que o componente recebe)
// ---------------------------------------------------------------------------

/** Login exibido no painel: usuário (app) ou, na falta, e-mail. */
export function loginOf(user: Doc<"users"> | null | undefined): string | null {
  return user?.username ?? user?.email ?? null;
}

/** O estado da pessoa que o componente espelha. */
export function clockPersonOf(user: Doc<"users">) {
  return {
    userId: user._id,
    name: user.name,
    login: loginOf(user),
    active: user.isActive,
    permitted: hasPermission(user, "ponto.registrar"),
  };
}

/**
 * Atualiza o espelho da pessoa no componente depois de uma mudança no
 * cadastro (ou da exclusão). Quem passa a bater ponto sem CPF é recusado pelo
 * componente, e a mudança inteira volta atrás. Durante a manutenção da virada
 * não grava: a importação copia o cadastro de todos de novo antes de virar.
 */
export async function syncClockPerson(
  ctx: MutationCtx,
  actor: Doc<"users"> | null,
  userId: Id<"users">
): Promise<void> {
  if (!(await pontoWritable(ctx))) return;
  const user = await ctx.db.get("users", userId);
  await ponto.mutate(ctx, components.ponto.people.sync, {
    actor: actor ? actorOf(actor) : null,
    person: user ? clockPersonOf(user) : { userId, removed: true as const },
  });
}

/**
 * Atualiza o espelho da pessoa no componente com o cadastro atual, sem
 * tratar como liberação (o CPF não é exigido aqui): antes das operações sobre
 * uma pessoa, porque nem todo cadastro novo passa por `syncClockPerson`.
 * Usuário que não existe mais no app fica como removido (o histórico fica).
 */
export async function refreshClockPerson(
  ctx: MutationCtx,
  actor: Doc<"users"> | null,
  userId: string
): Promise<void> {
  if (!(await pontoWritable(ctx))) return;
  const id = ctx.db.normalizeId("users", userId);
  const user = id ? await ctx.db.get("users", id) : null;
  const by = actor ? actorOf(actor) : null;
  if (user) await ponto.mutate(ctx, components.ponto.people.refresh, { actor: by, person: clockPersonOf(user) });
  else await ponto.mutate(ctx, components.ponto.people.sync, { actor: by, person: { userId, removed: true } });
}

/** Obras ativas (não arquivadas) com cerca do ponto, para a checagem da posição. */
export async function geofencedWorksites(ctx: Ctx) {
  const projects = await ctx.db.query("projects").withIndex("by_name").take(1000);
  const result = [];
  for (const project of projects) {
    if (project.archivedAt || !project.geofence) continue;
    result.push({
      projectId: project._id,
      name: project.name,
      latitude: project.geofence.latitude,
      longitude: project.geofence.longitude,
      radiusMeters: project.geofence.radiusMeters,
    });
  }
  return result;
}

/** Nome atual de cada obra (o homem-dia do mês mostra o nome de hoje). */
export async function projectNames(ctx: Ctx) {
  const projects = await ctx.db.query("projects").withIndex("by_name").take(1000);
  return projects.map((project) => ({ projectId: project._id, name: project.name }));
}

/** Endereço da foto de uma marcação (no armazenamento do app). */
export async function photoUrl(ctx: Ctx, storageId: string | null): Promise<string | null> {
  if (!storageId) return null;
  return (await ctx.storage.getUrl(storageId as Id<"_storage">)) ?? null;
}

/**
 * Autoriza a foto de uma marcação para a rota HTTP `/time-clock/photo/:punchId`:
 * quem tem `rh.ponto.read`, conferido a cada pedido.
 */
export async function authorizePunchPhoto(ctx: QueryCtx, punchId: string) {
  if (!(await ctx.auth.getUserIdentity())) return { status: "unauthenticated" as const };
  const user = await getUserByIdentity(ctx);
  if (!user) return { status: "unauthenticated" as const };
  if (!user.isActive || !hasPermission(user, "rh.ponto.read")) return { status: "forbidden" as const };
  const storageId = await ctx.runQuery(components.ponto.presence.punchPhoto, { punchId });
  return storageId
    ? { status: "ok" as const, storageId: storageId as Id<"_storage"> }
    : { status: "not_found" as const };
}
