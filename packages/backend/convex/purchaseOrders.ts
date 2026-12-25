import { v } from "convex/values";
import { internalMutation } from "./_generated/server";
import { engineeringOrPurchasingQuery, ordensCompraMutation, ordensCompraQuery } from "./lib/rbac";
import {
  purchaseOrderBilling,
  purchaseOrderDeliveryLocation,
  purchaseOrderStatus,
} from "./schema/procurement";
import { externalRefArgs } from "./model/kernel/externalRef";
import {
  bulkUpsertPurchaseOrders,
  createPurchaseOrder,
  deleteDraftPurchaseOrder,
  updatePurchaseOrder,
  upsertPurchaseOrder,
} from "./model/procurement/purchaseOrders";
import { setPurchaseOrderStatus } from "./model/procurement/purchaseOrderStatus";
import {
  discardPurchaseOrderPdfUpload,
  setPurchaseOrderPdf,
} from "./model/procurement/purchaseOrderPdf";
import {
  getPurchaseOrder,
  listPurchaseOrders,
  projectPurchaseSummary,
  projectPurchaseSummaryValidator,
  purchaseOrderDetailValidator,
  purchaseOrderListValidator,
  purchaseOrderListView,
  purchaseOrderOverview,
  purchaseOrderOverviewValidator,
  purchaseOrderReconciliation,
  purchaseOrderReconciliationValidator,
} from "./model/procurement/purchaseOrderQueries";
import {
  getShoppingList,
  insertPurchaseOrderLines,
  purchaseOrderLineInput,
  shoppingListValidator,
} from "./model/procurement/shoppingList";
import {
  listPurchaseOrderRows,
  purchaseOrderCompactListValidator,
} from "./model/procurement/purchaseOrderRows";
import {
  listPurchaseOrderProjectOptions,
  purchaseOrderProjectOptionValidator,
} from "./model/procurement/purchaseOrderProjectOptions";
import {
  notifyPurchaseOrderWeeklyCheck,
  purchaseOrderWeeklyCheckResultValidator,
} from "./model/procurement/purchaseOrderWeeklyCheck";

/**
 * Ordens de compra (OCs) das obras. O número ("26.37838CO") se repete entre
 * obras, então a OC é identificada por número + obra: é a chave de `upsert` e
 * `bulkUpsert`, que uma automação pode repetir sem duplicar. Datas em ms
 * (UTC); valores em centavos.
 */

/** Campos de uma OC lançada por automação ou pela carga da planilha. */
const orderFieldArgs = {
  /** Obra pelo id ou pelo número (ex.: 1779); um dos dois. */
  projectId: v.optional(v.id("projects")),
  projectLegacyNumber: v.optional(v.number()),
  /** Fornecedor do cadastro, ou o nome como está na OC (ligado ao cadastro se for idêntico). */
  supplierId: v.optional(v.id("suppliers")),
  supplierNameRaw: v.optional(v.string()),
  /** Uma da lista (`DISCIPLINES`), pela chave ou pelo nome; exigida nas OCs a partir de 01/01/2027. */
  discipline: v.optional(v.string()),
  description: v.optional(v.string()),
  /** Valor total da OC em centavos (inteiro > 0). */
  amountCents: v.number(),
  /** "direct": o fornecedor fatura o cliente da obra; "rlp": fatura a RLP. */
  billing: v.optional(purchaseOrderBilling),
  /** Faturamento direto: o cliente faturado (padrão: o cliente da obra). */
  billedToCustomerId: v.optional(v.id("customers")),
  deliveryLocation: v.optional(purchaseOrderDeliveryLocation),
  /** Emissão; o ano tem que ser o do prefixo do número. */
  issuedAt: v.number(),
  authorizedAt: v.optional(v.number()),
  authorizedBy: v.optional(v.string()),
  expectedDeliveryAt: v.optional(v.number()),
  deliveredAt: v.optional(v.number()),
  receivedBy: v.optional(v.string()),
  invoiceNumber: v.optional(v.string()),
  /** Sem status, vale o que os dados provam: NF → faturada, entrega → entregue, autorização → autorizada. */
  status: v.optional(purchaseOrderStatus),
  /** Link do PDF da OC no SharePoint (https://….sharepoint.com/…). */
  pdfSharePointUrl: v.optional(v.string()),
  /** OC reemitida: a que esta substitui. */
  supersedesId: v.optional(v.id("purchaseOrders")),
  notes: v.optional(v.string()),
  ...externalRefArgs,
};

const keyedOrderArgs = {
  /** Número da OC no formato AA.NNNNNCO (ex.: "26.37838CO"). */
  number: v.string(),
  ...orderFieldArgs,
};

/**
 * Emite uma OC no app. Sem `number`, recebe o próximo da sequência. Emitir já
 * autorizada exige `compras.autorizar`.
 */
export const create = ordensCompraMutation({
  args: {
    ...orderFieldArgs,
    number: v.optional(v.string()),
    /** O que a OC compra da lista de compras da obra (`shoppingList`). */
    lines: v.optional(v.array(purchaseOrderLineInput)),
  },
  returns: v.object({
    purchaseOrderId: v.id("purchaseOrders"),
    number: v.string(),
    warnings: v.array(v.string()),
  }),
  handler: async (ctx, { lines, ...args }) => {
    const result = await createPurchaseOrder(ctx, ctx.user, args);
    await insertPurchaseOrderLines(ctx, result.purchaseOrderId, lines ?? []);
    return result;
  },
});

/**
 * Cria a OC deste número nesta obra ou, se já existe, aplica os campos
 * informados (os omitidos ficam como estão). `warnings` avisa sem impedir:
 * o mesmo número em outra obra, datas fora de ordem. Lançar a OC já autorizada
 * exige `compras.autorizar`, exceto as emitidas antes de 01/01/2027 (carga
 * da planilha, autorizadas fora do app).
 */
export const upsert = ordensCompraMutation({
  args: keyedOrderArgs,
  returns: v.object({
    purchaseOrderId: v.id("purchaseOrders"),
    created: v.boolean(),
    changed: v.boolean(),
    warnings: v.array(v.string()),
  }),
  handler: async (ctx, args) => {
    return await upsertPurchaseOrder(ctx, ctx.user, args);
  },
});

/**
 * Carga em lote, até 100 OCs por chamada, com o resultado de cada uma
 * (`created`, `updated`, `unchanged` ou `error` com a mensagem): um item
 * recusado não impede os outros. Só OCs emitidas antes de 01/01/2027; dali em
 * diante a OC nasce no app. Por serem dessa época, entram já autorizadas sem
 * pedir `compras.autorizar`.
 */
export const bulkUpsert = ordensCompraMutation({
  args: { items: v.array(v.object(keyedOrderArgs)) },
  returns: v.array(
    v.object({
      index: v.number(),
      number: v.string(),
      outcome: v.union(
        v.literal("created"),
        v.literal("updated"),
        v.literal("unchanged"),
        v.literal("error")
      ),
      purchaseOrderId: v.union(v.id("purchaseOrders"), v.null()),
      message: v.union(v.string(), v.null()),
      warnings: v.array(v.string()),
    })
  ),
  handler: async (ctx, args) => {
    return await bulkUpsertPurchaseOrders(ctx, ctx.user, args.items);
  },
});

/**
 * Edição pelo app. Omitido mantém; `null` apaga o campo opcional. Preencher
 * ou trocar a data ou o autor da autorização exige `compras.autorizar`.
 */
export const update = ordensCompraMutation({
  args: {
    purchaseOrderId: v.id("purchaseOrders"),
    number: v.optional(v.string()),
    projectId: v.optional(v.id("projects")),
    supplierId: v.optional(v.union(v.id("suppliers"), v.null())),
    supplierNameRaw: v.optional(v.union(v.string(), v.null())),
    discipline: v.optional(v.union(v.string(), v.null())),
    description: v.optional(v.union(v.string(), v.null())),
    amountCents: v.optional(v.number()),
    billing: v.optional(v.union(purchaseOrderBilling, v.null())),
    billedToCustomerId: v.optional(v.union(v.id("customers"), v.null())),
    deliveryLocation: v.optional(v.union(purchaseOrderDeliveryLocation, v.null())),
    issuedAt: v.optional(v.number()),
    authorizedAt: v.optional(v.union(v.number(), v.null())),
    authorizedBy: v.optional(v.union(v.string(), v.null())),
    expectedDeliveryAt: v.optional(v.union(v.number(), v.null())),
    deliveredAt: v.optional(v.union(v.number(), v.null())),
    receivedBy: v.optional(v.union(v.string(), v.null())),
    invoiceNumber: v.optional(v.union(v.string(), v.null())),
    pdfSharePointUrl: v.optional(v.union(v.string(), v.null())),
    supersedesId: v.optional(v.union(v.id("purchaseOrders"), v.null())),
    notes: v.optional(v.union(v.string(), v.null())),
    ...externalRefArgs,
  },
  returns: v.object({ warnings: v.array(v.string()) }),
  handler: async (ctx, args) => {
    return await updatePurchaseOrder(ctx, ctx.user, args);
  },
});

/**
 * Muda o status pelo fluxo: rascunho → aguardando autorização → autorizada →
 * entregue → faturada (cancelar antes de faturar; voltar um passo corrige).
 * Autorizar exige também a permissão `compras.autorizar`.
 * `at` é a data do evento (padrão: agora) e `by` quem autorizou ou recebeu
 * (padrão: quem chama). Faturar exige `invoiceNumber`, se a OC ainda não tem.
 */
export const setStatus = ordensCompraMutation({
  args: {
    purchaseOrderId: v.id("purchaseOrders"),
    status: purchaseOrderStatus,
    at: v.optional(v.number()),
    by: v.optional(v.string()),
    invoiceNumber: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    await setPurchaseOrderStatus(ctx, ctx.user, args);
    return null;
  },
});

/** URL para enviar o PDF da OC (POST com Content-Type application/pdf). */
export const generatePdfUploadUrl = ordensCompraMutation({
  args: {},
  returns: v.string(),
  handler: async (ctx) => {
    return await ctx.storage.generateUploadUrl();
  },
});

/** Anexa o PDF enviado (`storageId`) e/ou o link do SharePoint; `null` remove. */
export const setPdf = ordensCompraMutation({
  args: {
    purchaseOrderId: v.id("purchaseOrders"),
    storageId: v.optional(v.union(v.id("_storage"), v.null())),
    sharePointUrl: v.optional(v.union(v.string(), v.null())),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    await setPurchaseOrderPdf(ctx, ctx.user, args);
    return null;
  },
});

/**
 * Apaga um PDF enviado por `generatePdfUploadUrl` que não chegou a ser
 * anexado (o `setPdf` falhou). Recusa o arquivo que já é o PDF de uma OC e o
 * enviado há mais de um dia.
 */
export const discardPdfUpload = ordensCompraMutation({
  args: { storageId: v.id("_storage") },
  returns: v.null(),
  handler: async (ctx, args) => {
    await discardPurchaseOrderPdfUpload(ctx, args.storageId);
    return null;
  },
});

/** Exclui uma OC em rascunho; as emitidas se cancelam (setStatus). */
export const remove = ordensCompraMutation({
  args: { purchaseOrderId: v.id("purchaseOrders") },
  returns: v.null(),
  handler: async (ctx, args) => {
    await deleteDraftPurchaseOrder(ctx, ctx.user, args.purchaseOrderId);
    return null;
  },
});

/**
 * OCs mais recentes primeiro (até 500; padrão 100). Filtros: obra, status,
 * fornecedor, número, e `view` para as filas da tela de Compras:
 * "awaiting_authorization", "deliveries_week" (previsão de entrega nesta
 * semana), "without_invoice" (entregue sem NF), "overdue_delivery". Os dois
 * de data pedem `now` (ms). `complete: false`: a busca parou no limite de
 * leitura e pode haver outras OCs com esses filtros.
 */
const listArgs = {
  projectId: v.optional(v.id("projects")),
  status: v.optional(purchaseOrderStatus),
  supplierId: v.optional(v.id("suppliers")),
  number: v.optional(v.string()),
  view: v.optional(purchaseOrderListView),
  now: v.optional(v.number()),
  limit: v.optional(v.number()),
};

export const list = ordensCompraQuery({
  args: listArgs,
  returns: purchaseOrderListValidator,
  handler: async (ctx, args) => {
    return await listPurchaseOrders(ctx, args);
  },
});

/** `list` para as tabelas do app: só as colunas, com cada obra uma vez só. */
export const listRows = ordensCompraQuery({
  args: listArgs,
  returns: purchaseOrderCompactListValidator,
  handler: async (ctx, args) => {
    return await listPurchaseOrderRows(ctx, args);
  },
});

export const get = ordensCompraQuery({
  args: { purchaseOrderId: v.id("purchaseOrders") },
  returns: v.union(purchaseOrderDetailValidator, v.null()),
  handler: async (ctx, args) => {
    return await getPurchaseOrder(ctx, args.purchaseOrderId);
  },
});

/**
 * Obras abertas (não arquivadas) para escolher a obra de uma OC nova, da de
 * número mais alto para a mais antiga. Abre com a mesma permissão das OCs:
 * quem compra pode não ler obras (obras.read).
 */
export const projectOptions = ordensCompraQuery({
  args: {},
  returns: v.array(purchaseOrderProjectOptionValidator),
  handler: async (ctx) => {
    return await listPurchaseOrderProjectOptions(ctx);
  },
});

/**
 * O que falta comprar da obra: os materiais dos orçamentos aprovados menos o
 * que já está em OC feita por esta lista (`create` com `lines`).
 */
export const shoppingList = engineeringOrPurchasingQuery({
  args: { projectId: v.id("projects") },
  returns: shoppingListValidator,
  handler: (ctx, { projectId }) => getShoppingList(ctx, projectId),
});

/** Contagens das filas da tela de Compras. */
export const overview = ordensCompraQuery({
  args: { now: v.number() },
  returns: purchaseOrderOverviewValidator,
  handler: async (ctx, args) => {
    return await purchaseOrderOverview(ctx, args.now);
  },
});

/** Contrato de material da obra, total comprado (por faturamento e status) e saldo. */
export const projectSummary = ordensCompraQuery({
  args: { projectId: v.id("projects") },
  returns: projectPurchaseSummaryValidator,
  handler: async (ctx, args) => {
    return await projectPurchaseSummary(ctx, args.projectId);
  },
});

/**
 * Conferência semanal: OCs paradas aguardando autorização, entregas
 * atrasadas, entregues sem NF, emitidas sem PDF e números lançados em mais de
 * uma obra. `staleDays` (padrão 7) é o atraso tolerado.
 */
export const reconciliation = ordensCompraQuery({
  args: {
    now: v.number(),
    staleDays: v.optional(v.number()),
    lookbackDays: v.optional(v.number()),
  },
  returns: purchaseOrderReconciliationValidator,
  handler: async (ctx, args) => {
    return await purchaseOrderReconciliation(ctx, args);
  },
});

/**
 * Cron de segunda de manhã: a conferência semanal vira aviso (N23) para quem
 * tem `compras.write`, só quando há algo a resolver.
 */
export const weeklyCheck = internalMutation({
  args: {},
  returns: purchaseOrderWeeklyCheckResultValidator,
  handler: async (ctx) => {
    return await notifyPurchaseOrderWeeklyCheck(ctx, Date.now());
  },
});
