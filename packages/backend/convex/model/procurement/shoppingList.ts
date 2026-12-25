import { v, type Infer } from "convex/values";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { notFound, ruleViolation } from "../../lib/domainErrors";
import { purchaseOrderStatus } from "../../schema/procurement";
import { normalizeText } from "../kernel/text";

/**
 * Lista de compras da obra: o material dos orçamentos aprovados, somado por
 * item, menos o que já está em ordem de compra. Nada disso é gravado: o saldo
 * sai das linhas das OCs (`purchaseOrderLines`), então cancelar uma OC devolve
 * os itens dela à lista.
 */

/** Teto de leitura por obra (o orçamento tem até 2000 linhas por publicação). */
const MAX_ITEMS = 6000;
const MAX_ORDERS = 1000;
/** Teto de linhas de uma OC feita pela lista. */
export const MAX_ORDER_LINES = 300;

export const purchaseOrderLineInput = v.object({
  /** Aba do orçamento em que o item está. */
  sheet: v.string(),
  description: v.string(),
  unit: v.optional(v.string()),
  materialId: v.optional(v.id("materials")),
  quantity: v.number(),
});
type LineInput = Infer<typeof purchaseOrderLineInput>;

export const shoppingListValidator = v.object({
  items: v.array(
    v.object({
      key: v.string(),
      sheet: v.string(),
      description: v.string(),
      unit: v.union(v.string(), v.null()),
      materialId: v.union(v.id("materials"), v.null()),
      /** Quantidade nos orçamentos aprovados; 0 no item comprado que saiu do orçamento. */
      plannedQuantity: v.number(),
      orderedQuantity: v.number(),
      /** Custo orçado do material, sem mão de obra e sem BDI. */
      plannedCents: v.number(),
      orders: v.array(
        v.object({ _id: v.id("purchaseOrders"), number: v.string(), status: purchaseOrderStatus })
      ),
    })
  ),
  /** Abas publicadas que o cliente não aprovou: ficam fora da lista. */
  unapprovedSheets: v.array(v.string()),
  truncated: v.boolean(),
});
export type ShoppingList = Infer<typeof shoppingListValidator>;

/** O mesmo item em locais diferentes é uma compra só; em abas diferentes, não. */
export function shoppingItemKey(item: Omit<LineInput, "quantity">): string {
  return [
    normalizeText(item.sheet),
    item.materialId ?? normalizeText(item.description),
    normalizeText(item.unit ?? ""),
  ].join("|");
}

const roundQuantity = (value: number) => Math.round(value * 10_000) / 10_000;

/**
 * As OCs que seguram itens da lista. Rascunho também segura, para ninguém
 * comprar duas vezes. A OC reemitida passa as linhas para a que a substitui, a
 * não ser que a nova tenha as próprias.
 */
export function ordersHoldingLines(
  orders: readonly Doc<"purchaseOrders">[],
  linesOf: ReadonlyMap<Id<"purchaseOrders">, readonly Doc<"purchaseOrderLines">[]>
): { order: Doc<"purchaseOrders">; lines: readonly Doc<"purchaseOrderLines">[] }[] {
  const replacement = new Map<Id<"purchaseOrders">, Doc<"purchaseOrders">>();
  for (const order of orders) {
    const issued = order.status !== "cancelled" && order.status !== "draft";
    if (issued && order.supersedesId) replacement.set(order.supersedesId, order);
  }
  return orders.flatMap((original) => {
    const lines = linesOf.get(original._id) ?? [];
    if (lines.length === 0) return [];
    let order = original;
    const seen = new Set([order._id]);
    for (let next = replacement.get(order._id); next && !seen.has(next._id); ) {
      if ((linesOf.get(next._id) ?? []).length > 0) return [];
      order = next;
      seen.add(order._id);
      next = replacement.get(order._id);
    }
    return order.status === "cancelled" ? [] : [{ order, lines }];
  });
}

export async function getShoppingList(
  ctx: QueryCtx,
  projectId: Id<"projects">
): Promise<ShoppingList> {
  const [takeoffs, items, orders] = await Promise.all([
    ctx.db
      .query("takeoffs")
      .withIndex("by_project", (q) => q.eq("projectId", projectId))
      .take(100),
    ctx.db
      .query("takeoffItems")
      .withIndex("by_project", (q) => q.eq("projectId", projectId))
      .take(MAX_ITEMS + 1),
    ctx.db
      .query("purchaseOrders")
      .withIndex("by_projectId_and_issuedAt", (q) => q.eq("projectId", projectId))
      .take(MAX_ORDERS + 1),
  ]);
  const approvedSheets = new Map<Id<"takeoffs">, Set<string> | null>();
  for (const takeoff of takeoffs) {
    if (takeoff.status === "archived") continue;
    const proposal = await ctx.db
      .query("clientProposals")
      .withIndex("by_takeoffId", (q) => q.eq("takeoffId", takeoff._id))
      .unique();
    approvedSheets.set(
      takeoff._id,
      // Sem aprovação registrada: o orçamento entrou direto na obra, inteiro.
      proposal?.approval
        ? new Set(proposal.approval.sheets.map((sheet) => normalizeText(sheet.name)))
        : null
    );
  }
  const names = new Map(takeoffs.map((takeoff) => [takeoff._id, takeoff.name]));

  const rows = new Map<string, ShoppingList["items"][number]>();
  const rowOf = (key: string, item: Omit<LineInput, "quantity">) => {
    let row = rows.get(key);
    if (!row) {
      row = {
        key,
        sheet: item.sheet,
        description: item.description,
        unit: item.unit ?? null,
        materialId: item.materialId ?? null,
        plannedQuantity: 0,
        orderedQuantity: 0,
        plannedCents: 0,
        orders: [],
      };
      rows.set(key, row);
    }
    return row;
  };

  const unapproved = new Set<string>();
  const planned = items
    .slice(0, MAX_ITEMS)
    .sort((a, b) => (a.sortOrder ?? Infinity) - (b.sortOrder ?? Infinity) || a.createdAt - b.createdAt);
  for (const item of planned) {
    const approved = approvedSheets.get(item.takeoffId);
    if (approved === undefined || item.externalRemovedAt !== undefined || !item.quantity) continue;
    const sheet = item.sheet?.trim() || names.get(item.takeoffId)!;
    if (approved && !approved.has(normalizeText(sheet))) {
      unapproved.add(sheet);
      continue;
    }
    const line = {
      sheet,
      description: item.rawDescription,
      unit: item.unit,
      materialId: item.materialId,
    };
    const row = rowOf(shoppingItemKey(line), line);
    row.plannedQuantity = roundQuantity(row.plannedQuantity + item.quantity);
    row.plannedCents +=
      item.materialTotalCents ?? Math.round(item.quantity * (item.estimatedUnitPriceCents ?? 0));
    // Marcado como comprado na própria linha, sem OC feita pela lista.
    if (item.status === "purchased") {
      row.orderedQuantity = roundQuantity(row.orderedQuantity + item.quantity);
    }
  }

  const linesOf = new Map<Id<"purchaseOrders">, Doc<"purchaseOrderLines">[]>();
  const readOrders = orders.slice(0, MAX_ORDERS);
  await Promise.all(
    readOrders.map(async (order) => {
      linesOf.set(order._id, await linesOfOrder(ctx, order._id));
    })
  );
  for (const { order, lines } of ordersHoldingLines(readOrders, linesOf)) {
    for (const line of lines) {
      const row = rowOf(line.itemKey, line);
      row.orderedQuantity = roundQuantity(row.orderedQuantity + line.quantity);
      if (!row.orders.some((known) => known._id === order._id)) {
        row.orders.push({ _id: order._id, number: order.number, status: order.status });
      }
    }
  }
  return {
    items: [...rows.values()],
    unapprovedSheets: [...unapproved],
    truncated: items.length > MAX_ITEMS || orders.length > MAX_ORDERS,
  };
}

async function linesOfOrder(ctx: QueryCtx, purchaseOrderId: Id<"purchaseOrders">) {
  return await ctx.db
    .query("purchaseOrderLines")
    .withIndex("by_purchaseOrderId", (q) => q.eq("purchaseOrderId", purchaseOrderId))
    .take(MAX_ORDER_LINES);
}

/** Grava o que a OC nova compra da lista. */
export async function insertPurchaseOrderLines(
  ctx: MutationCtx,
  purchaseOrderId: Id<"purchaseOrders">,
  lines: readonly LineInput[]
): Promise<void> {
  if (lines.length > MAX_ORDER_LINES) {
    throw ruleViolation(`Uma OC leva até ${MAX_ORDER_LINES} itens da lista: divida em mais de uma`);
  }
  const keys = new Set<string>();
  for (const line of lines) {
    const description = line.description.trim().slice(0, 500);
    if (!description) throw ruleViolation("Item da lista de compras sem descrição");
    if (!Number.isFinite(line.quantity) || line.quantity <= 0) {
      throw ruleViolation(`Informe quanto comprar de "${description}"`);
    }
    if (line.materialId && !(await ctx.db.get("materials", line.materialId))) {
      throw notFound(`O material de "${description}" não está mais no catálogo`);
    }
    const fields = { ...line, description, unit: line.unit?.trim() || undefined };
    const itemKey = shoppingItemKey(fields);
    if (keys.has(itemKey)) throw ruleViolation(`"${description}" está repetido na OC`);
    keys.add(itemKey);
    await ctx.db.insert("purchaseOrderLines", { purchaseOrderId, itemKey, ...fields });
  }
}

export async function deletePurchaseOrderLines(
  ctx: MutationCtx,
  purchaseOrderId: Id<"purchaseOrders">
): Promise<void> {
  for (const line of await linesOfOrder(ctx, purchaseOrderId)) {
    await ctx.db.delete("purchaseOrderLines", line._id);
  }
}
