import {
  DISCIPLINE_LABELS,
  disciplineOf,
  DISCIPLINES,
} from "@rlpapp/shared/compras/disciplines";
import {
  brasiliaYearOf,
  parsePurchaseOrderNumber,
  PURCHASE_ORDER_APP_CUTOFF,
  PURCHASE_ORDER_EARLIEST_DATE,
  PURCHASE_ORDER_MAX_FUTURE_MS,
  type PurchaseOrderStatus,
} from "@rlpapp/shared/compras/purchaseOrders";
import type { Doc, Id } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import { notFound, ruleViolation } from "../../lib/domainErrors";
import { isProjectArchived } from "../engineering/projects";

/**
 * Regras de uma ordem de compra (OC) que valem para o app, para a Agent API
 * (`/api/v1`, MCP) e para a carga da planilha: o número, as datas, o valor e
 * a obra. Tudo aqui só lê; quem grava (purchaseOrders.ts) valida antes de
 * escrever, para que um item recusado numa carga em lote não deixe nada pela
 * metade.
 */

const MAX_TEXT = 500;
const MAX_NOTES = 4000;
/**
 * Quantas OCs podem apontar para a mesma em supersedesId. Com o teto, ler as
 * substitutas de uma OC (por exemplo, para saber se ela foi reemitida) é
 * sempre completo.
 */
export const MAX_REPLACEMENTS_PER_ORDER = 20;

/** O número da OC normalizado ("26.37838co" → "26.37838CO"), ou recusa. */
export function readPurchaseOrderNumber(raw: string): {
  number: string;
  year: number;
  sequence: number;
} {
  const parsed = parsePurchaseOrderNumber(raw);
  if (!parsed) {
    throw ruleViolation(
      `Número de OC inválido: "${raw.trim()}". Use o formato AA.NNNNNCO (ex.: 26.37838CO)`
    );
  }
  return parsed;
}

/** "17/12/2026", em Brasília. */
export function brasiliaDateLabel(at: number): string {
  if (!Number.isFinite(at)) return String(at);
  const local = new Date(at - 3 * 60 * 60 * 1000);
  if (Number.isNaN(local.getTime())) return String(at);
  const dd = String(local.getUTCDate()).padStart(2, "0");
  const mm = String(local.getUTCMonth() + 1).padStart(2, "0");
  return `${dd}/${mm}/${local.getUTCFullYear()}`;
}

/**
 * Datas fora de 2015 até um ano a partir de hoje são erro de digitação (a
 * planilha tem "2184-03-20", "8761-11-15" e "1900-03-12").
 */
export function assertPurchaseOrderDate(
  label: string,
  at: number | undefined,
  now: number
): void {
  if (at === undefined) return;
  if (
    !Number.isFinite(at) ||
    at < PURCHASE_ORDER_EARLIEST_DATE ||
    at > now + PURCHASE_ORDER_MAX_FUTURE_MS
  ) {
    throw ruleViolation(
      `${label} fora do intervalo aceito (de 01/01/2015 até um ano a partir de hoje): ${brasiliaDateLabel(at)}`
    );
  }
}

/** O ano da emissão tem que ser o do prefixo do número (26.xxxxxCO → 2026). */
export function assertIssuedYearMatchesNumber(
  number: string,
  numberYear: number,
  issuedAt: number
): void {
  const issuedYear = brasiliaYearOf(issuedAt);
  if (issuedYear !== numberYear) {
    throw ruleViolation(
      `A OC ${number} é de ${numberYear}, mas a data de emissão é ${brasiliaDateLabel(issuedAt)}`
    );
  }
}

export function assertPurchaseOrderAmount(amountCents: number): void {
  if (!Number.isInteger(amountCents) || amountCents <= 0) {
    throw ruleViolation(
      "O valor da OC (amountCents) deve ser um número inteiro de centavos maior que zero"
    );
  }
}

/** Texto aparado, `undefined` se vazio; recusa o que passa do tamanho. */
export function cleanText(
  value: string | null | undefined,
  label: string,
  max = MAX_TEXT
): string | undefined {
  const trimmed = value?.trim();
  if (!trimmed) return undefined;
  if (trimmed.length > max) {
    throw ruleViolation(`${label} deve ter até ${max} caracteres`);
  }
  return trimmed;
}

const disciplineNames = DISCIPLINES.map((key) => `"${DISCIPLINE_LABELS[key]}"`).join(", ");

/**
 * A chave da disciplina informada. `keepUnknown`: a carga da planilha guarda o
 * texto que não está na lista, em vez de perder a OC por causa dele.
 */
export function readDiscipline(
  value: string,
  options: { keepUnknown: boolean }
): string | undefined {
  const text = cleanText(value, "A disciplina", 80);
  if (!text) return undefined;
  const discipline = disciplineOf(text);
  if (discipline) return discipline;
  if (options.keepUnknown) return text;
  throw ruleViolation(`Disciplina "${text}" não está na lista: use ${disciplineNames}`);
}

/**
 * A OC emitida no app precisa da disciplina para sair do rascunho: é por ela
 * que o comprado se compara com o orçado. As de antes da data de corte vieram
 * da planilha, que não tinha a lista.
 */
export function assertDisciplineInformed(order: {
  number: string;
  status: PurchaseOrderStatus;
  issuedAt: number;
  discipline?: string;
}): void {
  if (order.status === "draft" || order.status === "cancelled") return;
  if (order.issuedAt < PURCHASE_ORDER_APP_CUTOFF || disciplineOf(order.discipline)) return;
  throw ruleViolation(`Informe a disciplina da OC ${order.number}: ${disciplineNames}`);
}

export function cleanNotes(value: string | null | undefined): string | undefined {
  return cleanText(value, "As observações da OC", MAX_NOTES);
}

/** Link do PDF no SharePoint: https em *.sharepoint.com. */
export function cleanSharePointUrl(
  value: string | null | undefined
): string | undefined {
  const trimmed = value?.trim();
  if (!trimmed) return undefined;
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw ruleViolation("Link do SharePoint inválido");
  }
  if (url.protocol !== "https:" || !url.hostname.endsWith(".sharepoint.com")) {
    throw ruleViolation(
      "O link do PDF deve ser do SharePoint da empresa (https://….sharepoint.com/…)"
    );
  }
  if (trimmed.length > 2000) {
    throw ruleViolation("Link do SharePoint longo demais");
  }
  return trimmed;
}

/** A obra da OC existe e não está arquivada. */
export async function requireOpenProject(
  ctx: QueryCtx,
  projectId: Id<"projects">
): Promise<Doc<"projects">> {
  const project = await ctx.db.get("projects", projectId);
  if (!project) throw notFound("Obra não encontrada");
  if (isProjectArchived(project)) {
    throw ruleViolation(
      `A obra ${project.legacyNumber ?? project.name} está arquivada: restaure-a antes de lançar OCs`
    );
  }
  return project;
}

/** Obra pelo id ou pelo número legado (cargas de planilha só têm o número). */
export async function resolvePurchaseOrderProject(
  ctx: QueryCtx,
  input: { projectId?: Id<"projects">; projectLegacyNumber?: number }
): Promise<Doc<"projects">> {
  if (input.projectId) return await requireOpenProject(ctx, input.projectId);
  if (input.projectLegacyNumber === undefined) {
    throw ruleViolation("Informe a obra (projectId ou projectLegacyNumber)");
  }
  const matches = await ctx.db
    .query("projects")
    .withIndex("by_legacy_number", (q) =>
      q.eq("legacyNumber", input.projectLegacyNumber)
    )
    .take(2);
  if (matches.length === 0) {
    throw notFound(
      `Obra ${input.projectLegacyNumber} não encontrada. Cadastre-a antes (projects:upsertByLegacyNumber)`
    );
  }
  if (matches.length > 1) {
    throw ruleViolation(
      `Há mais de uma obra com o número ${input.projectLegacyNumber}: informe a obra pelo projectId`
    );
  }
  return await requireOpenProject(ctx, matches[0]!._id);
}

/** O que cada status exige dos dados da OC. */
export function assertStatusFields(
  status: PurchaseOrderStatus,
  fields: { invoiceNumber?: string }
): void {
  if (status === "invoiced" && !fields.invoiceNumber) {
    throw ruleViolation("Uma OC faturada precisa do número da nota fiscal (invoiceNumber)");
  }
}

/**
 * Avisos que não impedem o lançamento: o mesmo número em outra obra (é
 * legítimo, mas costuma ser engano) e datas fora de ordem.
 */
export async function purchaseOrderWarnings(
  ctx: QueryCtx,
  order: {
    number: string;
    projectId: Id<"projects">;
    issuedAt: number;
    deliveredAt?: number;
    authorizedAt?: number;
  }
): Promise<string[]> {
  const warnings: string[] = [];
  const sameNumber = await ctx.db
    .query("purchaseOrders")
    .withIndex("by_number", (q) => q.eq("number", order.number))
    .take(20);
  const otherProjects = sameNumber.filter((po) => po.projectId !== order.projectId);
  if (otherProjects.length > 0) {
    const labels: string[] = [];
    for (const po of otherProjects) {
      const project = await ctx.db.get("projects", po.projectId);
      labels.push(String(project?.legacyNumber ?? project?.name ?? po.projectId));
    }
    warnings.push(
      `A OC ${order.number} também está lançada na obra ${[...new Set(labels)].join(", ")}`
    );
  }
  if (order.deliveredAt !== undefined && order.deliveredAt < order.issuedAt) {
    warnings.push("A data de entrega é anterior à emissão da OC");
  }
  if (order.authorizedAt !== undefined && order.authorizedAt < order.issuedAt) {
    warnings.push("A data de autorização é anterior à emissão da OC");
  }
  return warnings;
}
