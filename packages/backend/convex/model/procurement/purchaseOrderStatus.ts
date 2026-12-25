import {
  canTransitionPurchaseOrder,
  PURCHASE_ORDER_STATUS_LABELS,
  type PurchaseOrderStatus,
} from "@rlpapp/shared/compras/purchaseOrders";
import type { WithoutSystemFields } from "convex/server";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { logAudit } from "../../lib/audit";
import { notFound, ruleViolation } from "../../lib/domainErrors";
import {
  assertDisciplineInformed,
  assertPurchaseOrderDate,
  assertStatusFields,
  cleanText,
  requireOpenProject,
} from "./purchaseOrderRules";
import { assertCanAuthorizePurchaseOrder } from "./purchaseOrderAuthorization";

/**
 * O status de uma OC é o ponto do fluxo a que os dados dela chegam. Cada passo
 * depois da emissão tem o dado que o prova (`FLOW`), e as três regras saem
 * dessa tabela: um dado novo avança até o passo que ele prova, desde que os do
 * meio estejam provados; voltar apaga os dados dos passos desfeitos; e não se
 * apaga o dado de um passo sem voltar.
 *
 * Só este arquivo grava a tabela (o ESLint barra as demais), então não há outro
 * caminho para um status que os dados não sustentam. A exceção são as OCs da
 * planilha, de antes da data de corte, que às vezes só têm a nota.
 */

type StepField =
  | "authorizedAt"
  | "authorizedBy"
  | "authorizedByUserId"
  | "deliveredAt"
  | "receivedBy"
  | "invoiceNumber";

type Proof = Pick<Doc<"purchaseOrders">, "authorizedAt" | "deliveredAt" | "invoiceNumber">;

/** O fluxo na ordem: o dado que prova cada passo e tudo o que ele registra. */
const FLOW: readonly {
  status: PurchaseOrderStatus;
  proof?: keyof Proof;
  records: readonly StepField[];
}[] = [
  { status: "awaiting_authorization", records: [] },
  {
    status: "authorized",
    proof: "authorizedAt",
    records: ["authorizedAt", "authorizedBy", "authorizedByUserId"],
  },
  { status: "delivered", proof: "deliveredAt", records: ["deliveredAt", "receivedBy"] },
  { status: "invoiced", proof: "invoiceNumber", records: ["invoiceNumber"] },
];

/** Posição no fluxo; rascunho e cancelada ficam fora dele (-1). */
function rankOf(status: PurchaseOrderStatus): number {
  return FLOW.findIndex((step) => step.status === status);
}

/** Voltar no fluxo: de cancelada, para rascunho, ou para um passo anterior. */
function isRewind(from: PurchaseOrderStatus, to: PurchaseOrderStatus): boolean {
  if (from === to || to === "cancelled") return false;
  return from === "cancelled" || rankOf(to) < rankOf(from);
}

/** O passo mais avançado que os dados provam. */
function furthestProven(proof: Proof): PurchaseOrderStatus {
  const proven = FLOW.filter((step) => step.proof && proof[step.proof] !== undefined);
  return proven[proven.length - 1]?.status ?? "awaiting_authorization";
}

/** O que sai da OC quando ela volta para `status`: o registro dos passos desfeitos. */
function undoneBy(status: PurchaseOrderStatus): Partial<Record<StepField, undefined>> {
  if (status === "cancelled") return {};
  const undone = FLOW.slice(rankOf(status) + 1).flatMap((step) => step.records);
  return Object.fromEntries(undone.map((field) => [field, undefined]));
}

const labels = (steps: typeof FLOW) =>
  steps.map(({ status }) => `"${PURCHASE_ORDER_STATUS_LABELS[status]}"`).join(" e ");

/** Avançar mais de um passo pede o dado dos do meio. */
function assertStepsProven(
  number: string,
  from: PurchaseOrderStatus,
  to: PurchaseOrderStatus,
  proof: Proof
): void {
  const skipped = FLOW.slice(Math.max(rankOf(from), 0) + 1, Math.max(rankOf(to), 0)).filter(
    (step) => step.proof && proof[step.proof] === undefined
  );
  if (skipped.length === 0) return;
  throw ruleViolation(
    `A OC ${number} está "${PURCHASE_ORDER_STATUS_LABELS[from]}" e não pode ir para "${PURCHASE_ORDER_STATUS_LABELS[to]}" sem passar por ${labels(skipped)}: registre antes a autorização e a entrega`
  );
}

/** Apagar o dado de um passo que a OC já deu deixaria o status sem prova. */
function assertProofKept(
  order: Doc<"purchaseOrders">,
  status: PurchaseOrderStatus,
  proof: Proof
): void {
  const erased = FLOW.slice(0, rankOf(status) + 1).filter(
    (step) =>
      step.proof && order[step.proof] !== undefined && proof[step.proof] === undefined
  );
  if (erased.length === 0) return;
  throw ruleViolation(
    `A OC ${order.number} está "${PURCHASE_ORDER_STATUS_LABELS[status]}": para apagar o registro de ${labels(erased)}, volte o status (purchaseOrders:setStatus)`
  );
}

type OrderFields = WithoutSystemFields<Doc<"purchaseOrders">>;

export async function insertPurchaseOrderRow(
  ctx: MutationCtx,
  values: OrderFields
): Promise<Id<"purchaseOrders">> {
  return await ctx.db.insert("purchaseOrders", values);
}

/** Regrava a OC com os valores que `resolveStatus` já conferiu. */
export async function rewritePurchaseOrder(
  ctx: MutationCtx,
  purchaseOrderId: Id<"purchaseOrders">,
  values: Partial<OrderFields> & Pick<OrderFields, "status">
): Promise<void> {
  await ctx.db.patch("purchaseOrders", purchaseOrderId, values);
}

/** Dados que não dizem em que passo a OC está (o PDF, por exemplo). */
export async function patchPurchaseOrderDetails(
  ctx: MutationCtx,
  purchaseOrderId: Id<"purchaseOrders">,
  details: Partial<Omit<OrderFields, "status" | StepField>>
): Promise<void> {
  await ctx.db.patch("purchaseOrders", purchaseOrderId, details);
}

/**
 * Status de uma OC lançada ou editada. Numa OC nova vale o informado (ou
 * o que os dados provam). Numa que já existe, nem o status informado nem os
 * dados a fazem voltar (isso é com purchaseOrders:setStatus), e os dados só a
 * avançam quando trazem algo novo: uma edição qualquer não refaz um passo que
 * o setStatus desfez. Cancelar também segue o fluxo: OC faturada não cancela.
 *
 * `historicalLoad`: a carga da planilha de OCs de antes da data de corte
 * registra o que já aconteceu, e às vezes só tem a nota; ela pode pular passos.
 */
export function resolveStatus(
  requested: PurchaseOrderStatus | undefined,
  existing: Doc<"purchaseOrders"> | null,
  proof: Proof,
  options: { number: string; historicalLoad: boolean; warnings: string[] }
): PurchaseOrderStatus {
  const status = targetStatus(requested, existing, proof, options.warnings);
  const current = existing?.status ?? "draft";
  if (!options.historicalLoad) {
    assertStepsProven(options.number, current, status, proof);
    if (existing) assertProofKept(existing, status, proof);
    assertNothingAhead(options.number, status, proof);
  }
  return status;
}

/** Dado de um passo que o status informado ainda não deu. */
function assertNothingAhead(number: string, status: PurchaseOrderStatus, proof: Proof): void {
  const proven = furthestProven(proof);
  if (status === "cancelled" || rankOf(proven) <= Math.max(rankOf(status), 0)) return;
  throw ruleViolation(
    `Os dados da OC ${number} já são de "${PURCHASE_ORDER_STATUS_LABELS[proven]}", mas o status informado é "${PURCHASE_ORDER_STATUS_LABELS[status]}": tire o status ou o dado a mais`
  );
}

/**
 * Entrar em "Autorizada" ou "Entregue" pelo status, sem dizer quando, registra
 * agora, como no setStatus: o passo não fica sem a data que o prova.
 */
export function datesOfStep(
  status: PurchaseOrderStatus,
  current: PurchaseOrderStatus | undefined,
  proof: Proof,
  now: number
): Pick<Proof, "authorizedAt" | "deliveredAt"> {
  const { authorizedAt, deliveredAt } = proof;
  if (status === current) return { authorizedAt, deliveredAt };
  return {
    authorizedAt: status === "authorized" ? (authorizedAt ?? now) : authorizedAt,
    deliveredAt: status === "delivered" ? (deliveredAt ?? now) : deliveredAt,
  };
}

function targetStatus(
  requested: PurchaseOrderStatus | undefined,
  existing: Doc<"purchaseOrders"> | null,
  proof: Proof,
  warnings: string[]
): PurchaseOrderStatus {
  const inferred = furthestProven(proof);
  if (!existing) return requested ?? inferred;
  if (requested) {
    const refused =
      isRewind(existing.status, requested) ||
      (requested === "cancelled" &&
        existing.status !== "cancelled" &&
        !canTransitionPurchaseOrder(existing.status, "cancelled"));
    if (!refused) return requested;
    warnings.push(
      `Status "${PURCHASE_ORDER_STATUS_LABELS[requested]}" ignorado: a OC ${existing.number} já está "${PURCHASE_ORDER_STATUS_LABELS[existing.status]}". Para voltar, use purchaseOrders:setStatus`
    );
    return existing.status;
  }
  const proofChanged =
    proof.invoiceNumber !== existing.invoiceNumber ||
    proof.deliveredAt !== existing.deliveredAt ||
    proof.authorizedAt !== existing.authorizedAt;
  return proofChanged && !isRewind(existing.status, inferred) ? inferred : existing.status;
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
  assertDisciplineInformed({ ...order, status: input.status });
  const now = Date.now();
  const at = input.at ?? now;
  assertPurchaseOrderDate("A data informada", at, now);
  await ctx.db.patch("purchaseOrders", order._id, {
    ...(isRewind(order.status, input.status)
      ? undoneBy(input.status)
      : recordOfStep(user, order, input, at)),
    status: input.status,
    updatedAt: now,
    updatedByUserId: user._id,
  });
  await logAudit(ctx, user, {
    action: "update",
    tableName: "purchaseOrders",
    recordId: order._id,
    entityLabel: `OC ${order.number}`,
    details: `Status: ${PURCHASE_ORDER_STATUS_LABELS[order.status]} → ${PURCHASE_ORDER_STATUS_LABELS[input.status]}`,
    changes: [{ field: "status", previousValue: order.status, newValue: input.status }],
  });
}

/** O que avançar para o passo registra na OC. */
function recordOfStep(
  user: Doc<"users">,
  order: Doc<"purchaseOrders">,
  input: SetPurchaseOrderStatusInput,
  at: number
): Partial<Pick<Doc<"purchaseOrders">, StepField>> {
  const by = cleanText(input.by, "O nome informado", 120) ?? user.name;
  switch (input.status) {
    case "authorized":
      assertCanAuthorizePurchaseOrder(user, order.number);
      return {
        authorizedAt: at,
        authorizedBy: by,
        authorizedByUserId: input.by ? undefined : user._id,
      };
    case "delivered":
      return { deliveredAt: at, receivedBy: by };
    case "invoiced": {
      const invoiceNumber =
        cleanText(input.invoiceNumber, "O número da nota fiscal", 60) ?? order.invoiceNumber;
      assertStatusFields("invoiced", { invoiceNumber });
      return { invoiceNumber };
    }
    case "draft":
    case "awaiting_authorization":
    case "cancelled":
      return {};
  }
}
