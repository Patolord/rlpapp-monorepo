import type { Infer } from "convex/values";
import { ConvexError } from "convex/values";
import {
  brasiliaYearOf,
  formatPurchaseOrderNumber,
  parsePurchaseOrderNumber,
  PURCHASE_ORDER_APP_CUTOFF,
  PURCHASE_ORDER_BULK_LIMIT,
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
import {
  externalRefLabel,
  readExternalRef,
  type ExternalRefInput,
} from "../kernel/externalRef";
import {
  assertMayWritePurchaseOrderAuthorization,
  isHistoricalPurchaseOrder,
} from "./purchaseOrderAuthorization";
import {
  assertDisciplineInformed,
  assertIssuedYearMatchesNumber,
  assertPurchaseOrderAmount,
  assertPurchaseOrderDate,
  assertStatusFields,
  brasiliaDateLabel,
  cleanNotes,
  cleanSharePointUrl,
  cleanText,
  MAX_REPLACEMENTS_PER_ORDER,
  purchaseOrderWarnings,
  readDiscipline,
  readPurchaseOrderNumber,
  requireOpenProject,
  resolvePurchaseOrderProject,
} from "./purchaseOrderRules";
import { deletePurchaseOrderLines } from "./shoppingList";
import { releasePurchaseOrderPdf } from "./purchaseOrderPdf";
import {
  datesOfStep,
  insertPurchaseOrderRow,
  resolveStatus,
  rewritePurchaseOrder,
} from "./purchaseOrderStatus";

/**
 * Ordens de compra (OCs): emitir no app, carregar da planilha de compras
 * (`upsert`/`bulkUpsert`, chave número + obra) e mudar o status. As regras de
 * cada campo estão em purchaseOrderRules.ts; quem pode autorizar, em
 * purchaseOrderAuthorization.ts; o PDF, em purchaseOrderPdf.ts; a leitura, em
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
): Promise<{ supplierId: Id<"suppliers"> | undefined; supplierNameRaw: string | undefined }> {
  // Os dois campos sempre voltam, um deles vazio: trocar o fornecedor
  // cadastrado por um nome solto (ou o contrário) apaga o anterior no patch.
  if (input.supplierId) {
    const supplier = await ctx.db.get("suppliers", input.supplierId);
    if (!supplier) throw notFound("Fornecedor não encontrado");
    return { supplierId: supplier._id, supplierNameRaw: undefined };
  }
  const rawName = cleanText(input.supplierNameRaw, "O nome do fornecedor", 200);
  if (rawName) {
    // Nome idêntico a um fornecedor cadastrado: liga ao cadastro.
    const matches = await ctx.db
      .query("suppliers")
      .withIndex("by_name", (q) => q.eq("name", rawName))
      .take(2);
    if (matches.length === 1) return { supplierId: matches[0]!._id, supplierNameRaw: undefined };
    return { supplierId: undefined, supplierNameRaw: rawName };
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

/** Cadeias de reemissão até esse tamanho; mais que isso é dado corrompido. */
const MAX_SUPERSEDES_CHAIN = 50;

/**
 * Recusa um supersedesId que fecharia um ciclo (A substitui B, B substitui A):
 * o resumo da obra tiraria as duas do total. Vale também para OC nova
 * (`orderId` ausente): a cadeia já longa demais é recusada na criação, e não
 * só na primeira edição.
 */
async function assertNoSupersedesCycle(
  ctx: QueryCtx,
  target: Doc<"purchaseOrders">,
  orderId: Id<"purchaseOrders"> | undefined
): Promise<void> {
  let current: Doc<"purchaseOrders"> | null = target;
  for (let step = 0; current && step < MAX_SUPERSEDES_CHAIN; step++) {
    if (orderId && current._id === orderId) {
      throw ruleViolation(
        `A OC ${target.number} já é uma reemissão desta (direta ou indiretamente): a substituição fecharia um ciclo`
      );
    }
    current = current.supersedesId ? await ctx.db.get("purchaseOrders", current.supersedesId) : null;
  }
  if (current) throw ruleViolation("A cadeia de reemissões desta OC é longa demais");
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
  now: number,
  options: { load: boolean }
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
  const statusWarnings: string[] = [];
  const historicalLoad = options.load && isHistoricalPurchaseOrder(existing, { issuedAt });
  const proof = { invoiceNumber, deliveredAt, authorizedAt };
  const status = resolveStatus(
    input.status,
    existing,
    proof,
    {
      number: parsed.number,
      historicalLoad,
      warnings: statusWarnings,
    }
  );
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
    // Reemissão é da mesma obra: o resumo de cada obra só enxerga as próprias OCs.
    if (superseded.projectId !== project._id) {
      throw ruleViolation(
        `A OC ${superseded.number} é de outra obra: uma reemissão fica na obra da OC original`
      );
    }
    await assertNoSupersedesCycle(ctx, superseded, existing?._id);
    if (supersedesId !== existing?.supersedesId) {
      const replacements = await ctx.db
        .query("purchaseOrders")
        .withIndex("by_supersedesId", (q) => q.eq("supersedesId", supersedesId))
        .take(MAX_REPLACEMENTS_PER_ORDER);
      if (replacements.length >= MAX_REPLACEMENTS_PER_ORDER) {
        throw ruleViolation(
          `A OC ${superseded.number} já tem ${MAX_REPLACEMENTS_PER_ORDER} substitutas: exclua uma em rascunho ou tire de uma delas a OC substituída (purchaseOrders:update com supersedesId: null) antes`
        );
      }
    }
  }

  if (existing && existing.projectId !== project._id) {
    const replacement = await ctx.db
      .query("purchaseOrders")
      .withIndex("by_supersedesId", (q) => q.eq("supersedesId", existing._id))
      .first();
    if (replacement) {
      throw ruleViolation(
        `A OC ${replacement.number} é reemissão desta: mude as duas de obra juntas, tirando antes a OC substituída da reemissão`
      );
    }
  }

  const discipline = pick(input.discipline, existing?.discipline, (value) =>
    readDiscipline(value, { keepUnknown: historicalLoad })
  );
  assertDisciplineInformed({ number: parsed.number, status, issuedAt, discipline });

  const externalRef = readExternalRef(input) ?? {
    externalSource: existing?.externalSource,
    externalId: existing?.externalId,
  };

  const values: PurchaseOrderValues = {
    number: parsed.number,
    sequence: parsed.sequence,
    projectId: project._id,
    ...(await resolveSupplier(ctx, input, existing)),
    discipline,
    description: pick(input.description, existing?.description, (value) =>
      cleanText(value, "A descrição da OC", 1000)
    ),
    amountCents,
    billing,
    billedToCustomerId,
    deliveryLocation: pick(input.deliveryLocation, existing?.deliveryLocation, same),
    issuedAt,
    ...(historicalLoad
      ? { authorizedAt, deliveredAt }
      : datesOfStep(status, existing?.status, proof, now)),
    authorizedBy: pick(input.authorizedBy, existing?.authorizedBy, (value) =>
      cleanText(value, "Quem autorizou", 120)
    ),
    expectedDeliveryAt,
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
  const warnings = [...statusWarnings, ...(await purchaseOrderWarnings(ctx, values))];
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
  const purchaseOrderId = await insertPurchaseOrderRow(ctx, {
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
  await rewritePurchaseOrder(ctx, existing._id, {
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
  const last = await ctx.db.query("purchaseOrders").withIndex("by_sequence").order("desc").first();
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
  const { values, project, warnings } = await preparePurchaseOrder(ctx, input, number, null, now, {
    load: false,
  });
  assertMayWritePurchaseOrderAuthorization(user, null, values, { historicalLoad: false });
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
  input: PurchaseOrderInput & { number: string },
  options: { beforeAppCutoff?: boolean } = {}
): Promise<UpsertPurchaseOrderResult> {
  const now = Date.now();
  const number = readPurchaseOrderNumber(input.number).number;
  const project = await resolvePurchaseOrderProject(ctx, input);
  const existing = await findPurchaseOrder(ctx, number, project._id);
  // A carga da planilha não toca OC do app: nem a que já está lançada com data
  // a partir do corte (mesmo que o item traga outra data), nem a que seria
  // gravada com essa data.
  const appCutoffError = () =>
    ruleViolation(
      `A partir de ${brasiliaDateLabel(PURCHASE_ORDER_APP_CUTOFF)} a OC nasce no app: lance-a com purchaseOrders:create ou purchaseOrders:upsert`
    );
  if (options.beforeAppCutoff && existing && existing.issuedAt >= PURCHASE_ORDER_APP_CUTOFF) {
    throw appCutoffError();
  }
  const prepared = await preparePurchaseOrder(
    ctx,
    { ...input, projectId: project._id },
    number,
    existing,
    now,
    { load: true }
  );
  if (options.beforeAppCutoff && prepared.values.issuedAt >= PURCHASE_ORDER_APP_CUTOFF) {
    throw appCutoffError();
  }
  // Caminho de carga: OCs da época da planilha entram já autorizadas.
  assertMayWritePurchaseOrderAuthorization(user, existing, prepared.values, {
    historicalLoad: true,
  });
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
    Date.now(),
    { load: true }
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
      const result = await upsertPurchaseOrder(ctx, user, item, { beforeAppCutoff: true });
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
    now,
    { load: false }
  );
  assertMayWritePurchaseOrderAuthorization(user, existing, values, { historicalLoad: false });
  const clash = await findPurchaseOrder(ctx, values.number, project._id);
  if (clash && clash._id !== existing._id) {
    throw alreadyExists(
      `A OC ${values.number} já está lançada na obra ${project.legacyNumber ?? project.name}`
    );
  }
  await patchPurchaseOrder(ctx, user, existing, values, now);
  return { warnings };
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
  await deletePurchaseOrderLines(ctx, order._id);
  await releasePurchaseOrderPdf(ctx, order.pdfFileId);
  await logAudit(ctx, user, {
    action: "delete",
    tableName: "purchaseOrders",
    recordId: order._id,
    entityLabel: `OC ${order.number}`,
    snapshotBefore: order,
  });
}
