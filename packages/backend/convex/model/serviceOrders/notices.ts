import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { activeUsersWithRole, notify, type NotificationInput } from "../notifications/notify";
import { canSeeOrder, orderLabel } from "./orders";

// Avisos das OS. O texto do aviso traz cliente, pendência e conversa, então só
// recebe quem pode abrir a OS agora: quem passou a visita adiante ou perdeu o
// acesso fica de fora, mesmo que já tenha participado dela.

/** A partir daqui, as visitas novas de um técnico viram um aviso só. */
const GROUP_FROM = 3;

type OrderNotice = Pick<NotificationInput, "title" | "body"> & { kind: "N20" | "N21" | "N22" };

/** Dos usuários informados, os que podem abrir esta OS hoje. */
export async function currentReaders(
  ctx: QueryCtx,
  order: Doc<"serviceOrders">,
  userIds: Iterable<Id<"users">>
): Promise<Id<"users">[]> {
  const readers: Id<"users">[] = [];
  for (const userId of new Set(userIds)) {
    const user = await ctx.db.get("users", userId);
    if (user?.isActive && canSeeOrder(user, order)) readers.push(userId);
  }
  return readers;
}

/** Quem responde pela OS no escritório: quem a abriu ou, se não puder, a engenharia. */
export async function officeContacts(
  ctx: QueryCtx,
  order: Doc<"serviceOrders">,
  authorId: Id<"users">
): Promise<Id<"users">[]> {
  if (order.createdByUserId !== authorId) {
    const creator = await currentReaders(ctx, order, [order.createdByUserId]);
    if (creator.length > 0) return creator;
  }
  return await activeUsersWithRole(ctx, "engenharia", "engenheiro");
}

export async function notifyOrder(
  ctx: MutationCtx,
  order: Doc<"serviceOrders">,
  recipients: Iterable<Id<"users">>,
  notice: OrderNotice,
  /** Ausente quando quem age é a rotina diária das visitas. */
  actorId?: Id<"users">
): Promise<void> {
  await notify(
    ctx,
    await currentReaders(ctx, order, recipients),
    {
      ...notice,
      category: "ordens_servico",
      target: "ordem_servico",
      params: { orderId: order._id },
    },
    { actorId }
  );
}

function visitWhen(order: Doc<"serviceOrders">): string {
  if (!order.scheduledFor) return "Sem data";
  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Sao_Paulo",
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(order.scheduledFor);
}

export async function notifyAssigned(
  ctx: MutationCtx,
  order: Doc<"serviceOrders">,
  actorId?: Id<"users">
): Promise<void> {
  if (!order.technicianId) return;
  await notifyOrder(
    ctx,
    order,
    [order.technicianId],
    { kind: "N20", title: "Ordem de serviço para você", body: `${orderLabel(order)}. ${visitWhen(order)}` },
    actorId
  );
}

/** Avisa cada técnico das visitas novas, num resumo só quando são várias. */
export async function notifyScheduled(
  ctx: MutationCtx,
  orders: Doc<"serviceOrders">[],
  actorId?: Id<"users">
): Promise<void> {
  const byTechnician = new Map<Id<"users">, Doc<"serviceOrders">[]>();
  for (const order of orders) {
    if (!order.technicianId) continue;
    const visits = byTechnician.get(order.technicianId) ?? [];
    byTechnician.set(order.technicianId, [...visits, order]);
  }
  for (const [technicianId, visits] of byTechnician) {
    if (visits.length < GROUP_FROM) {
      for (const order of visits) await notifyAssigned(ctx, order, actorId);
      continue;
    }
    const first = visits.reduce((a, b) => (b.date < a.date ? b : a));
    await notifyOrder(
      ctx,
      first,
      [technicianId],
      {
        kind: "N20",
        title: `${visits.length} visitas novas na sua agenda`,
        body: `A primeira: ${orderLabel(first)}. ${visitWhen(first)}`,
      },
      actorId
    );
  }
}

export async function notifyCanceled(
  ctx: MutationCtx,
  order: Doc<"serviceOrders">,
  reason: string,
  actorId?: Id<"users">
): Promise<void> {
  if (!order.technicianId) return;
  await notifyOrder(
    ctx,
    order,
    [order.technicianId],
    { kind: "N20", title: "Ordem de serviço cancelada", body: `${orderLabel(order)}. ${reason}` },
    actorId
  );
}
