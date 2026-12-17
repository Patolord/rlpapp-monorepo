import type { Infer } from "convex/values";
import { ConvexError } from "convex/values";
import {
  brasiliaYearOf,
  canTransitionPurchaseOrder,
  formatPurchaseOrderNumber,
  parsePurchaseOrderNumber,
  PURCHASE_ORDER_APP_CUTOFF,
  PURCHASE_ORDER_BULK_LIMIT,
  PURCHASE_ORDER_STATUS_LABELS,
  type PurchaseOrderStatus,
} from "@rlpapp/shared/compras/purchaseOrders";
import { errorMessage } from "@rlpapp/shared/errors";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { logAudit } from "../../lib/audit";
import { alreadyExists, notFound, ruleViolation } from "../../lib/domainErrors";
import type {
  purchaseOrderBilling,
  purchaseOrderDeliveryLocation,
} from "../../schema/procurement";
import { assertValidPdfUpload } from "../engineering/documents";
import {
  externalRefLabel,
  readExternalRef,
  type ExternalRefInput,
} from "../kernel/externalRef";
import {
  assertIssuedYearMatchesNumber,
  assertPurchaseOrderAmount,
  assertPurchaseOrderDate,
  assertStatusFields,
  brasiliaDateLabel,
  cleanNotes,
  cleanSharePointUrl,
  cleanText,
  inferPurchaseOrderStatus,
  purchaseOrderWarnings,
  readPurchaseOrderNumber,
  requireOpenProject,
  resolvePurchaseOrderProject,
} from "./purchaseOrderRules";

/**
 * Ordens de compra (OCs): emitir no app, carregar da planilha de compras
 * (`upsert`/`bulkUpsert`, chave número + obra), mudar o status e anexar o PDF.
 * As regras de cada campo estão em purchaseOrderRules.ts; a leitura, em
 * purchaseOrderQueries.ts.
 */

type Billing = Infer<typeof purchaseOrderBilling>;
type DeliveryLocation = Infer<typeof purchaseOrderDeliveryLocation>;

/**
 * Campos de uma OC como chegam de quem lança. Omitido mantém o valor atual (na
 * edição e no upsert de uma OC que já existe); `null` apaga um campo opcional.
 */
export type PurchaseOrderInput = ExternalRefInput & {
  number?: string;
  projectId?: Id<"projects">;
  /** Alternativa a projectId para cargas: o número da obra (ex.: 1779). */
  projectLegacyNumber?: number;
  supplierId?: Id<"suppliers"> | null;
  supplierNameRaw?: string | null;
  discipline?: string | null;
  description?: string | null;
  amountCents?: number;
  billing?: Billing | null;
  billedToCustomerId?: Id<"customers"> | null;
  deliveryLocation?: DeliveryLocation | null;
  issuedAt?: number;
  authorizedAt?: number | null;
  authorizedBy?: string | null;
  expectedDeliveryAt?: number | null;
  deliveredAt?: number | null;
  receivedBy?: string | null;
  invoiceNumber?: string | null;
  status?: PurchaseOrderStatus;
  pdfSharePointUrl?: string | null;
  supersedesId?: Id<"purchaseOrders"> | null;
  notes?: string | null;
};

/** O conteúdo de uma OC, sem os campos de controle (criação, edição, PDF). */
type PurchaseOrderValues = Omit<
  Doc<"purchaseOrders">,
  | "_id"
  | "_creationTime"
  | "createdAt"
  | "createdByUserId"
  | "updatedAt"
  | "updatedByUserId"
  | "pdfFileId"
  | "authorizedByUserId"
>;

/** Campos comparados para saber se um upsert mudou algo. */
const VALUE_FIELDS = [
  "number",
  "projectId",
  "supplierId",
  "supplierNameRaw",
  "discipline",
  "description",
  "amountCents",
  "billing",
  "billedToCustomerId",
  "deliveryLocation",
  "issuedAt",
  "authorizedAt",
  "authorizedBy",
  "expectedDeliveryAt",
  "deliveredAt",
  "receivedBy",
  "invoiceNumber",
  "status",
  "pdfSharePointUrl",
  "supersedesId",
  "notes",
  "externalSource",
  "externalId",
] as const satisfies readonly (keyof PurchaseOrderValues)[];

/** Omitido → o atual; null → apagado; valor → o valor tratado por `clean`. */
function pick<T, R>(
  input: T | null | undefined,
  current: R | undefined,
  clean: (value: T) => R | undefined
): R | undefined {
  if (input === undefined) return current;
  if (input === null) return undefined;
  return clean(input);
}

const same = <T>(value: T) => value;

/** Ordem do fluxo que os dados provam (rascunho e cancelada ficam de fora). */
const FLOW_RANK: Partial<Record<PurchaseOrderStatus, number>> & Record<
  "awaiting_authorization" | "authorized" | "delivered" | "invoiced",
  number
> = {
  awaiting_authorization: 1,
  authorized: 2,
  delivered: 3,
  invoiced: 4,
};

export async function findPurchaseOrder(
  ctx: QueryCtx,
  number: string,
  projectId: Id<"projects">
): Promise<Doc<"purchaseOrders"> | null> {
  return await ctx.db
    .query("purchaseOrders")
    .withIndex("by_number_and_projectId", (q) =>
      q.eq("number", number).eq("projectId", projectId)
    )
    .unique();
}

async function resolveSupplier(
  ctx: QueryCtx,
  input: PurchaseOrderInput,
  existing: Doc<"purchaseOrders"> | null
): Promise<{ supplierId?: Id<"suppliers">; supplierNameRaw?: string }> {
  if (input.supplierId) {
    const supplier = await ctx.db.get("suppliers", input.supplierId);
    if (!supplier) throw notFound("Fornecedor não encontrado");
    return { supplierId: supplier._id };
  }
  const rawName = cleanText(input.supplierNameRaw, "O nome do fornecedor", 200);
  if (rawName) {
    // Nome idêntico a um fornecedor cadastrado: liga ao cadastro.
    const matches = await ctx.db
      .query("suppliers")
      .withIndex("by_name", (q) => q.eq("name", rawName))
      .take(2);
    if (matches.length === 1) return { supplierId: matches[0]!._id };
    return { supplierNameRaw: rawName };
  }
  const cleared = input.supplierId === null || input.supplierNameRaw === null;
  if (existing && !cleared && (existing.supplierId || existing.supplierNameRaw)) {
    return {
      supplierId: existing.supplierId,
      supplierNameRaw: existing.supplierNameRaw,
    };
  }
  throw ruleViolation("Informe o fornecedor da OC (supplierId ou supplierNameRaw)");
}

/**
 * Valida tudo e monta o conteúdo da OC, sem gravar: uma recusa aqui não deixa
 * nada pela metade (é o que permite à carga em lote seguir para o próximo item).
 */
async function preparePurchaseOrder(
  ctx: QueryCtx,
  input: PurchaseOrderInput,
  number: string,
  existing: Doc<"purchaseOrders"> | null,
  now: number
): Promise<{ values: PurchaseOrderValues; project: Doc<"projects">; warnings: string[] }> {
  const parsed = readPurchaseOrderNumber(number);
  const project =
    input.projectId || input.projectLegacyNumber !== undefined
      ? await resolvePurchaseOrderProject(ctx, input)
      : existing
        ? await requireOpenProject(ctx, existing.projectId)
        : await resolvePurchaseOrderProject(ctx, input);

  const amountCents = input.amountCents ?? existing?.amountCents;
  if (amountCents === undefined) throw ruleViolation("Informe o valor da OC (amountCents)");
  assertPurchaseOrderAmount(amountCents);

  const issuedAt = input.issuedAt ?? existing?.issuedAt;
  if (issuedAt === undefined) throw ruleViolation("Informe a data de emissão da OC (issuedAt)");
  assertPurchaseOrderDate("A data de emissão", issuedAt, now);
  assertIssuedYearMatchesNumber(parsed.number, parsed.year, issuedAt);

  const authorizedAt = pick(input.authorizedAt, existing?.authorizedAt, same);
  const expectedDeliveryAt = pick(input.expectedDeliveryAt, existing?.expectedDeliveryAt, same);
  const deliveredAt = pick(input.deliveredAt, existing?.deliveredAt, same);
  assertPurchaseOrderDate("A data de autorização", authorizedAt, now);
  assertPurchaseOrderDate("A previsão de entrega", expectedDeliveryAt, now);
  assertPurchaseOrderDate("A data de entrega", deliveredAt, now);

  const invoiceNumber = pick(input.invoiceNumber, existing?.invoiceNumber, (value) =>
    cleanText(value, "O número da nota fiscal", 60)
  );
  const inferred = inferPurchaseOrderStatus({ invoiceNumber, deliveredAt, authorizedAt });
  // Sem status informado, os dados podem avançar a OC (a carga da semana traz
  // a NF de uma OC que estava entregue), nunca fazê-la voltar.
  const status =
    input.status ??
    (existing && (FLOW_RANK[inferred] ?? 0) <= (FLOW_RANK[existing.status] ?? Infinity)
      ? existing.status
      : inferred);
  assertStatusFields(status, { invoiceNumber });

  const billing = pick(input.billing, existing?.billing, same);
  let billedToCustomerId = pick(input.billedToCustomerId, existing?.billedToCustomerId, same);
  if (billing === "direct") {
    billedToCustomerId ??= project.customerId;
    if (billedToCustomerId && input.billedToCustomerId) {
      const customer = await ctx.db.get("customers", billedToCustomerId);
      if (!customer) throw notFound("Cliente faturado não encontrado");
    }
  } else if (input.billedToCustomerId) {
    throw ruleViolation(
      "Cliente faturado só se aplica ao faturamento direto (billing \"direct\")"
    );
  } else {
    billedToCustomerId = undefined;
  }

  const supersedesId = pick(input.supersedesId, existing?.supersedesId, same);
  if (supersedesId) {
    if (existing && supersedesId === existing._id) {
      throw ruleViolation("Uma OC não pode substituir a si mesma");
    }
    const superseded = await ctx.db.get("purchaseOrders", supersedesId);
    if (!superseded) throw notFound("A OC substituída (supersedesId) não foi encontrada");
  }

  const externalRef = readExternalRef(input) ?? {
    externalSource: existing?.externalSource,
    externalId: existing?.externalId,
  };

  const values: PurchaseOrderValues = {
    number: parsed.number,
    projectId: project._id,
    ...(await resolveSupplier(ctx, input, existing)),
    discipline: pick(input.discipline, existing?.discipline, (value) =>
      cleanText(value, "A disciplina", 80)
    ),
    description: pick(input.description, existing?.description, (value) =>
      cleanText(value, "A descrição da OC", 1000)
    ),
    amountCents,
    billing,
    billedToCustomerId,
    deliveryLocation: pick(input.deliveryLocation, existing?.deliveryLocation, same),
    issuedAt,
    authorizedAt,
    authorizedBy: pick(input.authorizedBy, existing?.authorizedBy, (value) =>
      cleanText(value, "Quem autorizou", 120)
    ),
    expectedDeliveryAt,
    deliveredAt,
    receivedBy: pick(input.receivedBy, existing?.receivedBy, (value) =>
      cleanText(value, "Quem recebeu", 120)
    ),
    invoiceNumber,
    status,
    pdfSharePointUrl: pick(input.pdfSharePointUrl, existing?.pdfSharePointUrl, cleanSharePointUrl),
    supersedesId,
    notes: pick(input.notes, existing?.notes, cleanNotes),
    externalSource: externalRef.externalSource,
    externalId: externalRef.externalId,
  };
  const warnings = await purchaseOrderWarnings(ctx, values);
  return { values, project, warnings };
}

type ValueField = (typeof VALUE_FIELDS)[number];

function changedFields(
  existing: Doc<"purchaseOrders">,
  values: PurchaseOrderValues
): ValueField[] {
  return VALUE_FIELDS.filter((field) => existing[field] !== values[field]);
}

function auditSource(values: PurchaseOrderValues): string | undefined {
  return values.externalSource && values.externalId
    ? externalRefLabel({ externalSource: values.externalSource, externalId: values.externalId })
    : undefined;
}

async function insertPurchaseOrder(
  ctx: MutationCtx,
  user: Doc<"users">,
  values: PurchaseOrderValues,
  now: number
): Promise<Id<"purchaseOrders">> {
  const purchaseOrderId = await ctx.db.insert("purchaseOrders", {
    ...values,
    createdAt: now,
    createdByUserId: user._id,
  });
  await logAudit(ctx, user, {
    action: "create",
    tableName: "purchaseOrders",
    recordId: purchaseOrderId,
    entityLabel: `OC ${values.number}`,
    source: auditSource(values),
    snapshotAfter: values,
  });
  return purchaseOrderId;
}

async function patchPurchaseOrder(
  ctx: MutationCtx,
  user: Doc<"users">,
  existing: Doc<"purchaseOrders">,
  values: PurchaseOrderValues,
  now: number
): Promise<boolean> {
  const fields = changedFields(existing, values);
  if (fields.length === 0) return false;
  await ctx.db.patch("purchaseOrders", existing._id, {
    ...values,
    updatedAt: now,
    updatedByUserId: user._id,
  });
  await logAudit(ctx, user, {
    action: "update",
    tableName: "purchaseOrders",
    recordId: existing._id,
    entityLabel: `OC ${values.number}`,
    source: auditSource(values),
    changes: fields.map((field) => ({
      field,
      previousValue: existing[field] === undefined ? undefined : String(existing[field]),
      newValue: values[field] === undefined ? undefined : String(values[field]),
    })),
  });
  return true;
}

/**
 * Próximo número da sequência: o maior já lançado mais um, com o prefixo do
 * ano corrente. A sequência continua de um ano para o outro (25.36072CO →
 * 26.36908CO), como na planilha.
 */
export async function nextPurchaseOrderNumber(ctx: QueryCtx, now: number): Promise<string> {
  const last = await ctx.db.query("purchaseOrders").withIndex("by_number").order("desc").first();
  const parsed = last ? parsePurchaseOrderNumber(last.number) : null;
  if (!parsed) {
    throw ruleViolation(
      "Ainda não há OCs para continuar a numeração: informe o número desta OC"
    );
  }
  return formatPurchaseOrderNumber(brasiliaYearOf(now), parsed.sequence + 1);
}

/** Emite uma OC (no app). Sem número, a OC recebe o próximo da sequência. */
export async function createPurchaseOrder(
  ctx: MutationCtx,
  user: Doc<"users">,
  input: PurchaseOrderInput
): Promise<{ purchaseOrderId: Id<"purchaseOrders">; number: string; warnings: string[] }> {
  const now = Date.now();
  const number = input.number?.trim()
    ? readPurchaseOrderNumber(input.number).number
    : await nextPurchaseOrderNumber(ctx, now);
  const { values, project, warnings } = await preparePurchaseOrder(ctx, input, number, null, now);
  if (await findPurchaseOrder(ctx, values.number, project._id)) {
    throw alreadyExists(
      `A OC ${values.number} já está lançada na obra ${project.legacyNumber ?? project.name}`
    );
  }
  const purchaseOrderId = await insertPurchaseOrder(ctx, user, values, now);
  return { purchaseOrderId, number: values.number, warnings };
}

export type UpsertPurchaseOrderResult = {
  purchaseOrderId: Id<"purchaseOrders">;
  created: boolean;
  changed: boolean;
  warnings: string[];
};

/**
 * Cria a OC deste número nesta obra ou, se ela já existe, aplica os campos
 * informados (os omitidos ficam como estão). Repetir a mesma carga não
 * duplica nem gera auditoria.
 */
export async function upsertPurchaseOrder(
  ctx: MutationCtx,
  user: Doc<"users">,
  input: PurchaseOrderInput & { number: string }
): Promise<UpsertPurchaseOrderResult> {
  const now = Date.now();
  const number = readPurchaseOrderNumber(input.number).number;
  const project = await resolvePurchaseOrderProject(ctx, input);
  const existing = await findPurchaseOrder(ctx, number, project._id);
  const prepared = await preparePurchaseOrder(
    ctx,
    { ...input, projectId: project._id },
    number,
    existing,
    now
  );
  if (!existing) {
    const purchaseOrderId = await insertPurchaseOrder(ctx, user, prepared.values, now);
    return { purchaseOrderId, created: true, changed: true, warnings: prepared.warnings };
  }
  const changed = await patchPurchaseOrder(ctx, user, existing, prepared.values, now);
  return { purchaseOrderId: existing._id, created: false, changed, warnings: prepared.warnings };
}

/**
 * Valida a OC como o upsert faria, sem gravar: o que seria lançado e os
 * avisos. Para simulações (a migração das propostas em modo de teste).
 */
export async function previewPurchaseOrderUpsert(
  ctx: QueryCtx,
  input: PurchaseOrderInput & { number: string }
): Promise<{ exists: boolean; warnings: string[] }> {
  const number = readPurchaseOrderNumber(input.number).number;
  const project = await resolvePurchaseOrderProject(ctx, input);
  const existing = await findPurchaseOrder(ctx, number, project._id);
  const { warnings } = await preparePurchaseOrder(
    ctx,
    { ...input, projectId: project._id },
    number,
    existing,
    Date.now()
  );
  return { exists: existing !== null, warnings };
}

export type BulkUpsertItemResult = {
  index: number;
  number: string;
  outcome: "created" | "updated" | "unchanged" | "error";
  purchaseOrderId: Id<"purchaseOrders"> | null;
  message: string | null;
  warnings: string[];
};

/**
 * Carga em lote (até 100 OCs), com o resultado de cada item: um item recusado
 * não impede os outros. Só aceita OCs emitidas antes da data de corte
 * (01/01/2027): dali em diante a OC nasce no app.
 */
export async function bulkUpsertPurchaseOrders(
  ctx: MutationCtx,
  user: Doc<"users">,
  items: (PurchaseOrderInput & { number: string })[]
): Promise<BulkUpsertItemResult[]> {
  if (items.length > PURCHASE_ORDER_BULK_LIMIT) {
    throw ruleViolation(`No máximo ${PURCHASE_ORDER_BULK_LIMIT} OCs por chamada`);
  }
  const results: BulkUpsertItemResult[] = [];
  for (const [index, item] of items.entries()) {
    try {
      if (item.issuedAt !== undefined && item.issuedAt >= PURCHASE_ORDER_APP_CUTOFF) {
        throw ruleViolation(
          `A partir de ${brasiliaDateLabel(PURCHASE_ORDER_APP_CUTOFF)} a OC nasce no app: lance-a com purchaseOrders:create ou purchaseOrders:upsert`
        );
      }
      const result = await upsertPurchaseOrder(ctx, user, item);
      results.push({
        index,
        number: item.number.trim().toUpperCase(),
        outcome: result.created ? "created" : result.changed ? "updated" : "unchanged",
        purchaseOrderId: result.purchaseOrderId,
        message: null,
        warnings: result.warnings,
      });
    } catch (error) {
      // Recusas de regra (ConvexError) viram o resultado do item; a validação
      // acontece antes de qualquer escrita, então nada do item ficou gravado.
      // Um erro interno derruba o lote inteiro.
      if (!(error instanceof ConvexError)) throw error;
      results.push({
        index,
        number: item.number.trim().toUpperCase(),
        outcome: "error",
        purchaseOrderId: null,
        message: errorMessage(error, "Erro ao lançar a OC"),
        warnings: [],
      });
    }
  }
  return results;
}

/** Edição de uma OC pelo app (por id; pode trocar número e obra). */
export async function updatePurchaseOrder(
  ctx: MutationCtx,
  user: Doc<"users">,
  input: PurchaseOrderInput & { purchaseOrderId: Id<"purchaseOrders"> }
): Promise<{ warnings: string[] }> {
  const existing = await ctx.db.get("purchaseOrders", input.purchaseOrderId);
  if (!existing) throw notFound("OC não encontrada");
  const now = Date.now();
  const number = input.number?.trim() ? input.number : existing.number;
  const { values, project, warnings } = await preparePurchaseOrder(
    ctx,
    input,
    number,
    existing,
    now
  );
  const clash = await findPurchaseOrder(ctx, values.number, project._id);
  if (clash && clash._id !== existing._id) {
    throw alreadyExists(
      `A OC ${values.number} já está lançada na obra ${project.legacyNumber ?? project.name}`
    );
  }
  await patchPurchaseOrder(ctx, user, existing, values, now);
  return { warnings };
}

export type SetPurchaseOrderStatusInput = {
  purchaseOrderId: Id<"purchaseOrders">;
  status: PurchaseOrderStatus;
  /** Data do evento (autorização, entrega); padrão: agora. */
  at?: number;
  /** Quem autorizou / recebeu, se não for quem está lançando. */
  by?: string;
  invoiceNumber?: string;
};

/**
 * Muda o status seguindo o fluxo (rascunho → aguardando autorização →
 * autorizada → entregue → faturada; cancelar a qualquer momento antes de
 * faturar). Avançar registra a data e quem; voltar um passo limpa o que o
 * passo desfeito tinha registrado.
 */
export async function setPurchaseOrderStatus(
  ctx: MutationCtx,
  user: Doc<"users">,
  input: SetPurchaseOrderStatusInput
): Promise<void> {
  const order = await ctx.db.get("purchaseOrders", input.purchaseOrderId);
  if (!order) throw notFound("OC não encontrada");
  if (order.status === input.status) return;
  if (!canTransitionPurchaseOrder(order.status, input.status)) {
    throw ruleViolation(
      `A OC ${order.number} está "${PURCHASE_ORDER_STATUS_LABELS[order.status]}" e não pode ir para "${PURCHASE_ORDER_STATUS_LABELS[input.status]}"`
    );
  }
  await requireOpenProject(ctx, order.projectId);
  const now = Date.now();
  const at = input.at ?? now;
  assertPurchaseOrderDate("A data informada", at, now);
  const by = cleanText(input.by, "O nome informado", 120) ?? user.name;

  const patch: Partial<Doc<"purchaseOrders">> = {
    status: input.status,
    updatedAt: now,
    updatedByUserId: user._id,
  };
  switch (input.status) {
    case "authorized":
      if (order.status === "awaiting_authorization" || order.status === "draft") {
        patch.authorizedAt = at;
        patch.authorizedBy = by;
        patch.authorizedByUserId = input.by ? undefined : user._id;
      } else {
        // Voltando de entregue: a entrega é desfeita.
        patch.deliveredAt = undefined;
        patch.receivedBy = undefined;
      }
      break;
    case "awaiting_authorization":
    case "draft":
      patch.authorizedAt = undefined;
      patch.authorizedBy = undefined;
      patch.authorizedByUserId = undefined;
      break;
    case "delivered":
      if (order.status === "authorized") {
        patch.deliveredAt = at;
        patch.receivedBy = by;
      }
      break;
    case "invoiced": {
      const invoiceNumber =
        cleanText(input.invoiceNumber, "O número da nota fiscal", 60) ?? order.invoiceNumber;
      assertStatusFields("invoiced", { invoiceNumber });
      patch.invoiceNumber = invoiceNumber;
      break;
    }
    case "cancelled":
      break;
  }
  await ctx.db.patch("purchaseOrders", order._id, patch);
  await logAudit(ctx, user, {
    action: "update",
    tableName: "purchaseOrders",
    recordId: order._id,
    entityLabel: `OC ${order.number}`,
    details: `Status: ${PURCHASE_ORDER_STATUS_LABELS[order.status]} → ${PURCHASE_ORDER_STATUS_LABELS[input.status]}`,
    changes: [{ field: "status", previousValue: order.status, newValue: input.status }],
  });
}

/**
 * Anexa (ou troca) o PDF da OC: um arquivo enviado ao storage ou o link do
 * SharePoint. `null` remove; o arquivo substituído é apagado do storage.
 */
export async function setPurchaseOrderPdf(
  ctx: MutationCtx,
  user: Doc<"users">,
  input: {
    purchaseOrderId: Id<"purchaseOrders">;
    storageId?: Id<"_storage"> | null;
    sharePointUrl?: string | null;
  }
): Promise<void> {
  const order = await ctx.db.get("purchaseOrders", input.purchaseOrderId);
  if (!order) throw notFound("OC não encontrada");
  const patch: Partial<Doc<"purchaseOrders">> = {
    updatedAt: Date.now(),
    updatedByUserId: user._id,
  };
  if (input.storageId !== undefined) {
    if (input.storageId) await assertValidPdfUpload(ctx, input.storageId);
    patch.pdfFileId = input.storageId ?? undefined;
  }
  if (input.sharePointUrl !== undefined) {
    patch.pdfSharePointUrl = cleanSharePointUrl(input.sharePointUrl);
  }
  await ctx.db.patch("purchaseOrders", order._id, patch);
  if (input.storageId !== undefined && order.pdfFileId && order.pdfFileId !== input.storageId) {
    await ctx.storage.delete(order.pdfFileId);
  }
  await logAudit(ctx, user, {
    action: "update",
    tableName: "purchaseOrders",
    recordId: order._id,
    entityLabel: `OC ${order.number}`,
    details: "PDF da OC atualizado",
  });
}

/** Exclui uma OC em rascunho (as demais se cancelam, para ficar o histórico). */
export async function deleteDraftPurchaseOrder(
  ctx: MutationCtx,
  user: Doc<"users">,
  purchaseOrderId: Id<"purchaseOrders">
): Promise<void> {
  const order = await ctx.db.get("purchaseOrders", purchaseOrderId);
  if (!order) throw notFound("OC não encontrada");
  if (order.status !== "draft") {
    throw ruleViolation("Só OCs em rascunho podem ser excluídas; as demais se cancelam");
  }
  const replacement = await ctx.db
    .query("purchaseOrders")
    .withIndex("by_supersedesId", (q) => q.eq("supersedesId", order._id))
    .first();
  if (replacement) {
    throw ruleViolation(`A OC ${replacement.number} substitui esta; não é possível excluí-la`);
  }
  await ctx.db.delete("purchaseOrders", order._id);
  if (order.pdfFileId) await ctx.storage.delete(order.pdfFileId);
  await logAudit(ctx, user, {
    action: "delete",
    tableName: "purchaseOrders",
    recordId: order._id,
    entityLabel: `OC ${order.number}`,
    snapshotBefore: order,
  });
}
