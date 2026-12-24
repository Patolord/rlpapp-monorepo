import { v, type Infer } from "convex/values";
import { DAY_MS, weekStartOf } from "@rlpapp/shared/compras/priceReference";
import {
  isPurchaseOrderDeliveryOverdue,
  normalizePurchaseOrderNumber,
  overdueDeliveryCutoff,
  PURCHASE_ORDER_STATUSES,
  type PurchaseOrderStatus,
} from "@rlpapp/shared/compras/purchaseOrders";
import type { Doc, Id } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import {
  purchaseOrderBilling,
  purchaseOrderDeliveryLocation,
  purchaseOrderStatus,
} from "../../schema/procurement";
import { ruleViolation } from "../../lib/domainErrors";
import { MAX_REPLACEMENTS_PER_ORDER } from "./purchaseOrderRules";
import { externalRefOf, externalRefReturnFields } from "../kernel/externalRef";

/**
 * Leitura das ordens de compra: a lista (geral, por obra, pelos filtros da
 * tela de Compras), o detalhe, as contagens dos filtros, o resumo de compras
 * da obra contra o contrato de material e a conferência semanal.
 */

const DEFAULT_LIMIT = 100;
const MAX_LIMIT = 500;
/** Teto de documentos lidos por filtro feito depois do índice. */
const MAX_SCAN = 4000;
/** Compras de uma obra cabem folgadas nisto (a maior tem poucas centenas). */
const MAX_PROJECT_ORDERS = 2000;
const MAX_PROJECT_CONTRACTS = 200;

export const purchaseOrderListView = v.union(
  v.literal("awaiting_authorization"),
  v.literal("deliveries_week"),
  v.literal("without_invoice"),
  v.literal("overdue_delivery")
);
type ListView = Infer<typeof purchaseOrderListView>;

export const purchaseOrderItemValidator = v.object({
  _id: v.id("purchaseOrders"),
  number: v.string(),
  projectId: v.id("projects"),
  projectName: v.string(),
  projectLegacyNumber: v.union(v.number(), v.null()),
  projectSlug: v.union(v.string(), v.null()),
  supplierId: v.union(v.id("suppliers"), v.null()),
  supplierName: v.string(),
  /** Nome como está na OC, quando o fornecedor não está no cadastro. */
  supplierNameRaw: v.union(v.string(), v.null()),
  discipline: v.union(v.string(), v.null()),
  description: v.union(v.string(), v.null()),
  amountCents: v.number(),
  billing: v.union(purchaseOrderBilling, v.null()),
  deliveryLocation: v.union(purchaseOrderDeliveryLocation, v.null()),
  issuedAt: v.number(),
  authorizedAt: v.union(v.number(), v.null()),
  authorizedBy: v.union(v.string(), v.null()),
  expectedDeliveryAt: v.union(v.number(), v.null()),
  deliveredAt: v.union(v.number(), v.null()),
  receivedBy: v.union(v.string(), v.null()),
  invoiceNumber: v.union(v.string(), v.null()),
  status: purchaseOrderStatus,
  hasPdf: v.boolean(),
  pdfSharePointUrl: v.union(v.string(), v.null()),
  supersedesId: v.union(v.id("purchaseOrders"), v.null()),
  supersededById: v.union(v.id("purchaseOrders"), v.null()),
  notes: v.union(v.string(), v.null()),
  ...externalRefReturnFields,
});
export type PurchaseOrderItem = Infer<typeof purchaseOrderItemValidator>;

export const purchaseOrderDetailValidator = v.object({
  ...purchaseOrderItemValidator.fields,
  billedToCustomerId: v.union(v.id("customers"), v.null()),
  billedToCustomerName: v.union(v.string(), v.null()),
  pdfUrl: v.union(v.string(), v.null()),
  /** A mesma OC (número) lançada em outras obras. */
  sameNumberElsewhere: v.array(
    v.object({
      purchaseOrderId: v.id("purchaseOrders"),
      projectId: v.id("projects"),
      projectName: v.string(),
      projectLegacyNumber: v.union(v.number(), v.null()),
      projectSlug: v.union(v.string(), v.null()),
    })
  ),
  createdAt: v.number(),
  updatedAt: v.union(v.number(), v.null()),
});

type Lookups = {
  projects: Map<Id<"projects">, Doc<"projects"> | null>;
  suppliers: Map<Id<"suppliers">, Doc<"suppliers"> | null>;
};

async function cachedGet<T extends "projects" | "suppliers">(
  ctx: QueryCtx,
  cache: Map<Id<T>, Doc<T> | null>,
  table: T,
  id: Id<T>
): Promise<Doc<T> | null> {
  if (!cache.has(id)) cache.set(id, await ctx.db.get(table, id));
  return cache.get(id) ?? null;
}

async function toItem(
  ctx: QueryCtx,
  order: Doc<"purchaseOrders">,
  lookups: Lookups
): Promise<PurchaseOrderItem> {
  const project = await cachedGet(ctx, lookups.projects, "projects", order.projectId);
  const supplier = order.supplierId
    ? await cachedGet(ctx, lookups.suppliers, "suppliers", order.supplierId)
    : null;
  // Só uma substituta já emitida torna esta OC reemitida: em rascunho ou
  // cancelada, a original continua valendo (como no resumo da obra).
  const replacements = await ctx.db
    .query("purchaseOrders")
    .withIndex("by_supersedesId", (q) => q.eq("supersedesId", order._id))
    .take(MAX_REPLACEMENTS_PER_ORDER);
  const replacement = replacements.find(
    (candidate) => candidate.status !== "draft" && candidate.status !== "cancelled"
  );
  return {
    _id: order._id,
    number: order.number,
    projectId: order.projectId,
    projectName: project?.name ?? "Obra removida",
    projectLegacyNumber: project?.legacyNumber ?? null,
    projectSlug: project?.slug ?? null,
    supplierId: order.supplierId ?? null,
    supplierName: supplier?.name ?? order.supplierNameRaw ?? "Fornecedor não informado",
    supplierNameRaw: order.supplierNameRaw ?? null,
    discipline: order.discipline ?? null,
    description: order.description ?? null,
    amountCents: order.amountCents,
    billing: order.billing ?? null,
    deliveryLocation: order.deliveryLocation ?? null,
    issuedAt: order.issuedAt,
    authorizedAt: order.authorizedAt ?? null,
    authorizedBy: order.authorizedBy ?? null,
    expectedDeliveryAt: order.expectedDeliveryAt ?? null,
    deliveredAt: order.deliveredAt ?? null,
    receivedBy: order.receivedBy ?? null,
    invoiceNumber: order.invoiceNumber ?? null,
    status: order.status,
    hasPdf: Boolean(order.pdfFileId || order.pdfSharePointUrl),
    pdfSharePointUrl: order.pdfSharePointUrl ?? null,
    supersedesId: order.supersedesId ?? null,
    supersededById: replacement?._id ?? null,
    notes: order.notes ?? null,
    ...externalRefOf(order),
  };
}

function newLookups(): Lookups {
  return { projects: new Map(), suppliers: new Map() };
}

/** Entregue e sem nota fiscal: a fila de "OCs sem NF". */
function isWithoutInvoice(order: Doc<"purchaseOrders">): boolean {
  return order.status === "delivered" && !order.invoiceNumber;
}

function currentWeek(now: number): { start: number; end: number } {
  const start = weekStartOf(now);
  return { start, end: start + 7 * DAY_MS };
}

/** A consulta de índice que melhor serve cada combinação de filtros. */
function baseQuery(
  ctx: QueryCtx,
  args: ListPurchaseOrdersArgs
): AsyncIterable<Doc<"purchaseOrders">> {
  const orders = ctx.db.query("purchaseOrders");
  if (args.number) {
    const number = normalizePurchaseOrderNumber(args.number);
    return orders.withIndex("by_number", (q) => q.eq("number", number));
  }
  if (args.projectId) {
    const projectId = args.projectId;
    return orders
      .withIndex("by_projectId_and_issuedAt", (q) => q.eq("projectId", projectId))
      .order("desc");
  }
  switch (args.view) {
    case "awaiting_authorization":
      return orders
        .withIndex("by_status_and_issuedAt", (q) => q.eq("status", "awaiting_authorization"))
        .order("desc");
    case "without_invoice":
      return orders
        .withIndex("by_status_and_issuedAt", (q) => q.eq("status", "delivered"))
        .order("desc");
    case "overdue_delivery": {
      // Só as autorizadas com previsão vencida, das mais atrasadas para as
      // menos: as autorizadas com entrega futura não gastam o limite da busca.
      const cutoff = overdueDeliveryCutoff(args.now ?? 0);
      return orders.withIndex("by_status_and_expectedDeliveryAt", (q) =>
        q.eq("status", "authorized").gte("expectedDeliveryAt", 0).lt("expectedDeliveryAt", cutoff)
      );
    }
    case "deliveries_week": {
      const week = currentWeek(args.now ?? 0);
      return orders.withIndex("by_expectedDeliveryAt", (q) =>
        q.gte("expectedDeliveryAt", week.start).lt("expectedDeliveryAt", week.end)
      );
    }
    case undefined:
      break;
  }
  if (args.status) {
    const status = args.status;
    return orders
      .withIndex("by_status_and_issuedAt", (q) => q.eq("status", status))
      .order("desc");
  }
  if (args.supplierId) {
    const supplierId = args.supplierId;
    return orders
      .withIndex("by_supplierId_and_issuedAt", (q) => q.eq("supplierId", supplierId))
      .order("desc");
  }
  return orders.withIndex("by_issuedAt").order("desc");
}

function matchesFilters(order: Doc<"purchaseOrders">, args: ListPurchaseOrdersArgs): boolean {
  if (args.projectId && order.projectId !== args.projectId) return false;
  if (args.status && order.status !== args.status) return false;
  if (args.supplierId && order.supplierId !== args.supplierId) return false;
  switch (args.view) {
    case "awaiting_authorization":
      return order.status === "awaiting_authorization";
    case "without_invoice":
      return isWithoutInvoice(order);
    case "overdue_delivery":
      return isPurchaseOrderDeliveryOverdue(order, args.now ?? 0);
    case "deliveries_week": {
      const week = currentWeek(args.now ?? 0);
      return (
        order.status !== "cancelled" &&
        order.expectedDeliveryAt !== undefined &&
        order.expectedDeliveryAt >= week.start &&
        order.expectedDeliveryAt < week.end
      );
    }
    case undefined:
      return true;
  }
}

export type ListPurchaseOrdersArgs = {
  projectId?: Id<"projects">;
  status?: PurchaseOrderStatus;
  supplierId?: Id<"suppliers">;
  number?: string;
  view?: ListView;
  /** Agora (ms): obrigatório para "deliveries_week" e "overdue_delivery". */
  now?: number;
  limit?: number;
};

export const purchaseOrderListValidator = v.object({
  orders: v.array(purchaseOrderItemValidator),
  /**
   * false quando a busca parou no limite de leitura antes de juntar `limit`
   * OCs: pode haver outras que casam com os filtros (busque pelo número).
   */
  complete: v.boolean(),
});

/** `listPurchaseOrders` para as tabelas: obra uma vez só e sem campos vazios. */
export const purchaseOrderCompactListValidator = v.object({
  projects: v.array(
    v.object({
      projectId: v.id("projects"),
      projectName: v.string(),
      projectLegacyNumber: v.optional(v.number()),
      projectSlug: v.optional(v.string()),
    })
  ),
  orders: v.array(
    v.object({
      _id: v.id("purchaseOrders"),
      number: v.string(),
      /** Posição da obra em `projects`. */
      project: v.number(),
      supplierName: v.string(),
      discipline: v.optional(v.string()),
      description: v.optional(v.string()),
      amountCents: v.number(),
      issuedAt: v.number(),
      expectedDeliveryAt: v.optional(v.number()),
      deliveredAt: v.optional(v.number()),
      invoiceNumber: v.optional(v.string()),
      status: purchaseOrderStatus,
      hasPdf: v.optional(v.literal(true)),
      pdfSharePointUrl: v.optional(v.string()),
      supersededById: v.optional(v.id("purchaseOrders")),
    })
  ),
  complete: v.boolean(),
});

export async function listPurchaseOrderRows(
  ctx: QueryCtx,
  args: ListPurchaseOrdersArgs
): Promise<Infer<typeof purchaseOrderCompactListValidator>> {
  const { orders, complete } = await listPurchaseOrders(ctx, args);
  const projects: Infer<typeof purchaseOrderCompactListValidator>["projects"] = [];
  const position = new Map<Id<"projects">, number>();
  const rows = orders.map((order) => {
    let project = position.get(order.projectId);
    if (project === undefined) {
      project = projects.length;
      position.set(order.projectId, project);
      projects.push({
        projectId: order.projectId,
        projectName: order.projectName,
        projectLegacyNumber: order.projectLegacyNumber ?? undefined,
        projectSlug: order.projectSlug ?? undefined,
      });
    }
    return {
      _id: order._id,
      number: order.number,
      project,
      supplierName: order.supplierName,
      discipline: order.discipline ?? undefined,
      description: order.description ?? undefined,
      amountCents: order.amountCents,
      issuedAt: order.issuedAt,
      expectedDeliveryAt: order.expectedDeliveryAt ?? undefined,
      deliveredAt: order.deliveredAt ?? undefined,
      invoiceNumber: order.invoiceNumber ?? undefined,
      status: order.status,
      hasPdf: order.hasPdf ? (true as const) : undefined,
      pdfSharePointUrl: order.pdfSharePointUrl ?? undefined,
      supersededById: order.supersededById ?? undefined,
    };
  });
  return { projects, orders: rows, complete };
}

export async function listPurchaseOrders(
  ctx: QueryCtx,
  args: ListPurchaseOrdersArgs
): Promise<Infer<typeof purchaseOrderListValidator>> {
  if (
    (args.view === "deliveries_week" || args.view === "overdue_delivery") &&
    args.now === undefined
  ) {
    throw ruleViolation(`Informe now (ms) para o filtro "${args.view}"`);
  }
  const limit = Math.min(Math.max(Math.floor(args.limit ?? DEFAULT_LIMIT), 1), MAX_LIMIT);
  const lookups = newLookups();
  const orders: PurchaseOrderItem[] = [];
  let scanned = 0;
  let complete = true;
  for await (const order of baseQuery(ctx, args)) {
    if (++scanned > MAX_SCAN) {
      complete = false;
      break;
    }
    if (!matchesFilters(order, args)) continue;
    orders.push(await toItem(ctx, order, lookups));
    if (orders.length >= limit) break;
  }
  return { orders, complete };
}

export async function getPurchaseOrder(
  ctx: QueryCtx,
  purchaseOrderId: Id<"purchaseOrders">
): Promise<Infer<typeof purchaseOrderDetailValidator> | null> {
  const order = await ctx.db.get("purchaseOrders", purchaseOrderId);
  if (!order) return null;
  const lookups = newLookups();
  const item = await toItem(ctx, order, lookups);
  const customer = order.billedToCustomerId
    ? await ctx.db.get("customers", order.billedToCustomerId)
    : null;
  const sameNumber = await ctx.db
    .query("purchaseOrders")
    .withIndex("by_number", (q) => q.eq("number", order.number))
    .take(20);
  const sameNumberElsewhere = [];
  for (const other of sameNumber) {
    if (other._id === order._id) continue;
    const project = await cachedGet(ctx, lookups.projects, "projects", other.projectId);
    sameNumberElsewhere.push({
      purchaseOrderId: other._id,
      projectId: other.projectId,
      projectName: project?.name ?? "Obra removida",
      projectLegacyNumber: project?.legacyNumber ?? null,
      projectSlug: project?.slug ?? null,
    });
  }
  return {
    ...item,
    billedToCustomerId: order.billedToCustomerId ?? null,
    billedToCustomerName: customer?.name ?? null,
    pdfUrl: order.pdfFileId ? await ctx.storage.getUrl(order.pdfFileId) : null,
    sameNumberElsewhere,
    createdAt: order.createdAt,
    updatedAt: order.updatedAt ?? null,
  };
}

export const purchaseOrderOverviewValidator = v.object({
  awaitingAuthorization: v.number(),
  deliveriesThisWeek: v.number(),
  withoutInvoice: v.number(),
  overdueDeliveries: v.number(),
  /**
   * Filtros cuja busca parou no limite de leitura: a contagem é um mínimo e
   * a lista do filtro pode não ter todas as OCs.
   */
  incomplete: v.array(purchaseOrderListView),
});

/** Contagens dos filtros da tela de Compras (cada uma lê até MAX_SCAN OCs). */
export async function purchaseOrderOverview(
  ctx: QueryCtx,
  now: number
): Promise<Infer<typeof purchaseOrderOverviewValidator>> {
  const incomplete: ListView[] = [];
  const count = async (view: ListView) => {
    const args: ListPurchaseOrdersArgs = { view, now };
    let total = 0;
    let scanned = 0;
    for await (const order of baseQuery(ctx, args)) {
      if (++scanned > MAX_SCAN) {
        incomplete.push(view);
        break;
      }
      if (matchesFilters(order, args)) total++;
    }
    return total;
  };
  return {
    awaitingAuthorization: await count("awaiting_authorization"),
    deliveriesThisWeek: await count("deliveries_week"),
    withoutInvoice: await count("without_invoice"),
    overdueDeliveries: await count("overdue_delivery"),
    incomplete,
  };
}

export const projectPurchaseSummaryValidator = v.object({
  projectId: v.id("projects"),
  /** Soma do valor de material dos contratos de venda da obra (base + aditivos); null se nenhum informa. */
  materialsContractCents: v.union(v.number(), v.null()),
  laborContractCents: v.union(v.number(), v.null()),
  contractValueCents: v.number(),
  contractCount: v.number(),
  /** OCs que contam como compra: não canceladas, não rascunho e não substituídas. */
  purchasedCents: v.number(),
  purchasedDirectCents: v.number(),
  purchasedRlpCents: v.number(),
  /** Contrato de material menos o comprado; null sem valor de material no contrato. */
  balanceCents: v.union(v.number(), v.null()),
  orderCount: v.number(),
  /**
   * false quando a obra passa do limite de OCs ou de contratos lidos: os
   * totais são parciais e o saldo vem null.
   */
  complete: v.boolean(),
  /** As OCs da obra couberam no limite lido (o comprado é o total). */
  ordersComplete: v.boolean(),
  /** Os contratos da obra couberam no limite lido (o contrato de material é o total). */
  contractsComplete: v.boolean(),
  byStatus: v.array(
    v.object({ status: purchaseOrderStatus, count: v.number(), amountCents: v.number() })
  ),
});

/** Uma OC entra no total comprado da obra? */
function countsAsPurchase(
  order: Doc<"purchaseOrders">,
  supersededIds: Set<Id<"purchaseOrders">>
): boolean {
  return order.status !== "cancelled" && order.status !== "draft" && !supersededIds.has(order._id);
}

/** Contrato de material, total comprado e saldo da obra. */
export async function projectPurchaseSummary(
  ctx: QueryCtx,
  projectId: Id<"projects">
): Promise<Infer<typeof projectPurchaseSummaryValidator>> {
  const orders = await ctx.db
    .query("purchaseOrders")
    .withIndex("by_projectId_and_issuedAt", (q) => q.eq("projectId", projectId))
    .take(MAX_PROJECT_ORDERS + 1);
  const ordersTruncated = orders.length > MAX_PROJECT_ORDERS;
  if (ordersTruncated) orders.pop();
  // Uma OC reemitida (outra aponta para ela em supersedesId) sai do total
  // quando a que a substitui foi emitida: uma substituta em rascunho ou
  // cancelada ainda não tira a original.
  const supersededIds = new Set<Id<"purchaseOrders">>();
  for (const order of orders) {
    if (order.supersedesId && order.status !== "cancelled" && order.status !== "draft") {
      supersededIds.add(order.supersedesId);
    }
  }
  const byStatus = new Map<PurchaseOrderStatus, { count: number; amountCents: number }>();
  let purchasedDirectCents = 0;
  let purchasedRlpCents = 0;
  for (const order of orders) {
    const entry = byStatus.get(order.status) ?? { count: 0, amountCents: 0 };
    entry.count++;
    entry.amountCents += order.amountCents;
    byStatus.set(order.status, entry);
    if (!countsAsPurchase(order, supersededIds)) continue;
    if (order.billing === "direct") purchasedDirectCents += order.amountCents;
    else purchasedRlpCents += order.amountCents;
  }

  // Contratos de venda ao cliente desta obra (sem direção = venda, legado).
  const contracts = await ctx.db
    .query("contracts")
    .withIndex("by_project", (q) => q.eq("projectId", projectId))
    .take(MAX_PROJECT_CONTRACTS + 1);
  const contractsTruncated = contracts.length > MAX_PROJECT_CONTRACTS;
  if (contractsTruncated) contracts.pop();
  const complete = !ordersTruncated && !contractsTruncated;
  const sales = contracts.filter((c) => (c.direction ?? "client_sale") === "client_sale");
  const sumOptional = (values: (number | undefined)[]) =>
    values.some((value) => value !== undefined)
      ? values.reduce<number>((total, value) => total + (value ?? 0), 0)
      : null;
  const materialsContractCents = sumOptional(sales.map((c) => c.materialsValueCents));
  const purchasedCents = purchasedDirectCents + purchasedRlpCents;
  return {
    projectId,
    materialsContractCents,
    laborContractCents: sumOptional(sales.map((c) => c.laborValueCents)),
    contractValueCents: sales.reduce((total, c) => total + c.valueCents, 0),
    contractCount: sales.length,
    purchasedCents,
    purchasedDirectCents,
    purchasedRlpCents,
    balanceCents:
      !complete || materialsContractCents === null ? null : materialsContractCents - purchasedCents,
    orderCount: orders.length,
    complete,
    ordersComplete: !ordersTruncated,
    contractsComplete: !contractsTruncated,
    byStatus: PURCHASE_ORDER_STATUSES.flatMap((status) => {
      const entry = byStatus.get(status);
      return entry ? [{ status, ...entry }] : [];
    }),
  };
}

export const purchaseOrderReconciliationValidator = v.object({
  periodStart: v.number(),
  generatedAt: v.number(),
  /** Aguardando autorização há mais de `staleDays` dias. */
  awaitingAuthorization: v.array(purchaseOrderItemValidator),
  /** Previsão de entrega vencida e ainda não entregue. */
  overdueDeliveries: v.array(purchaseOrderItemValidator),
  /** Entregues há mais de `staleDays` dias sem nota fiscal. */
  deliveredWithoutInvoice: v.array(purchaseOrderItemValidator),
  /** Emitidas (fora rascunho e canceladas) sem PDF nem link do SharePoint. */
  missingPdf: v.array(purchaseOrderItemValidator),
  /** Números lançados em mais de uma obra (pode ser legítimo; confira). */
  sharedNumbers: v.array(
    v.object({ number: v.string(), projectLegacyNumbers: v.array(v.union(v.number(), v.null())) })
  ),
  truncated: v.boolean(),
});

/** Teto de itens de cada lista da conferência semanal. */
export const RECONCILIATION_LIST_CAP = 100;

/**
 * Conferência semanal: o que está parado ou incompleto nas OCs emitidas nos
 * últimos `lookbackDays` dias (padrão 400), para quem cuida da planilha e
 * do app conferirem juntos. Cada lista traz até 100 OCs.
 */
export async function purchaseOrderReconciliation(
  ctx: QueryCtx,
  args: { now: number; staleDays?: number; lookbackDays?: number }
): Promise<Infer<typeof purchaseOrderReconciliationValidator>> {
  const staleMs = (args.staleDays ?? 7) * DAY_MS;
  const periodStart = args.now - (args.lookbackDays ?? 400) * DAY_MS;
  const lookups = newLookups();
  const lists = {
    awaitingAuthorization: [] as PurchaseOrderItem[],
    overdueDeliveries: [] as PurchaseOrderItem[],
    deliveredWithoutInvoice: [] as PurchaseOrderItem[],
    missingPdf: [] as PurchaseOrderItem[],
  };
  const push = async (list: PurchaseOrderItem[], order: Doc<"purchaseOrders">) => {
    if (list.length < RECONCILIATION_LIST_CAP) list.push(await toItem(ctx, order, lookups));
  };
  const numbers = new Map<string, Set<Id<"projects">>>();
  let scanned = 0;
  let truncated = false;
  for await (const order of ctx.db
    .query("purchaseOrders")
    .withIndex("by_issuedAt", (q) => q.gte("issuedAt", periodStart))
    .order("desc")) {
    if (++scanned > MAX_SCAN) {
      truncated = true;
      break;
    }
    const projects = numbers.get(order.number) ?? new Set();
    projects.add(order.projectId);
    numbers.set(order.number, projects);
    if (order.status === "awaiting_authorization" && order.issuedAt < args.now - staleMs) {
      await push(lists.awaitingAuthorization, order);
    }
    if (isPurchaseOrderDeliveryOverdue(order, args.now)) {
      await push(lists.overdueDeliveries, order);
    }
    if (isWithoutInvoice(order) && (order.deliveredAt ?? order.issuedAt) < args.now - staleMs) {
      await push(lists.deliveredWithoutInvoice, order);
    }
    if (
      order.status !== "draft" &&
      order.status !== "cancelled" &&
      !order.pdfFileId &&
      !order.pdfSharePointUrl
    ) {
      await push(lists.missingPdf, order);
    }
  }
  const sharedNumbers = [];
  for (const [number, projectIds] of numbers) {
    if (projectIds.size < 2) continue;
    const legacyNumbers = [];
    for (const projectId of projectIds) {
      const project = await cachedGet(ctx, lookups.projects, "projects", projectId);
      legacyNumbers.push(project?.legacyNumber ?? null);
    }
    sharedNumbers.push({ number, projectLegacyNumbers: legacyNumbers });
    if (sharedNumbers.length >= RECONCILIATION_LIST_CAP) break;
  }
  return {
    periodStart,
    generatedAt: args.now,
    ...lists,
    sharedNumbers,
    truncated,
  };
}
