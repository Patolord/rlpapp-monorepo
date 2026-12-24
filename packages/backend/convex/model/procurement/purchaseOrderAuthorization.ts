import {
  PURCHASE_ORDER_APP_CUTOFF,
  type PurchaseOrderStatus,
} from "@rlpapp/shared/compras/purchaseOrders";
import type { Doc } from "../../_generated/dataModel";
import { forbidden } from "../../lib/accessErrors";
import { hasPermission } from "../../lib/rbac";

/**
 * Quem autoriza uma OC. Emitir e editar pedem `compras.write`; pôr a OC em
 * "Autorizada" pede também `compras.autorizar` (por padrão, só a diretoria;
 * os demais, administração inclusive, por ajuste individual). Vale para toda escrita que
 * autoriza:
 *
 * - `setStatus` para "Autorizada" vindo de rascunho ou de "Aguardando
 *   autorização" (voltar de "Entregue" para "Autorizada" desfaz a entrega e não
 *   autoriza de novo);
 * - `create`, `update`, `upsert` e `bulkUpsert` quando o resultado está
 *   autorizado (status "Autorizada" ou adiante, informado ou inferido, ou data
 *   ou autor da autorização preenchidos) e a OC ainda não estava, ou quando
 *   trocam a data ou o autor da autorização de uma OC já autorizada;
 * - as mesmas escritas quando mudam o que foi autorizado: valor, fornecedor ou
 *   obra de uma OC que continua autorizada. Sem a permissão, o caminho é
 *   devolver a OC para "Aguardando autorização", editar e enviar de novo.
 *
 * Carga histórica: `upsert` e `bulkUpsert` de uma OC emitida antes da data de
 * corte (01/01/2027, `PURCHASE_ORDER_APP_CUTOFF`) não pedem `compras.autorizar`.
 * Essas OCs foram autorizadas fora do app, na época da planilha de compras, e
 * a carga só registra o que já aconteceu: o agente que importa a planilha (com
 * o token de alguém de compras) precisa conseguir carregar as OCs já
 * autorizadas. A exceção vale só pela emissão, a de antes e a de depois da
 * escrita, e só nesses dois caminhos de carga; `create`, `update` e
 * `setStatus` são ações no app e sempre pedem a permissão. Dali em diante a OC
 * nasce no app e passa por quem pode autorizar: por isso, levar para depois do
 * corte a emissão de uma OC já autorizada também pede a permissão.
 */

type AuthorizationFields = Pick<
  Doc<"purchaseOrders">,
  | "status"
  | "authorizedAt"
  | "authorizedBy"
  | "issuedAt"
  | "amountCents"
  | "supplierId"
  | "supplierNameRaw"
  | "projectId"
>;

/** Status que só existem depois da autorização. */
const AUTHORIZED_STATUSES: readonly PurchaseOrderStatus[] = [
  "authorized",
  "delivered",
  "invoiced",
];

function isAuthorized(order: AuthorizationFields): boolean {
  return (
    AUTHORIZED_STATUSES.includes(order.status) ||
    order.authorizedAt !== undefined ||
    order.authorizedBy !== undefined
  );
}

/** Muda o que foi autorizado: quanto, de quem ou para qual obra. */
function changesAuthorizedTerms(current: AuthorizationFields, next: AuthorizationFields): boolean {
  return (
    next.amountCents !== current.amountCents ||
    next.supplierId !== current.supplierId ||
    next.supplierNameRaw !== current.supplierNameRaw ||
    next.projectId !== current.projectId
  );
}

/** Leva para depois da data de corte uma OC que pode ter entrado autorizada pela carga. */
function leavesHistoricalPeriod(current: AuthorizationFields, next: AuthorizationFields): boolean {
  return (
    current.issuedAt < PURCHASE_ORDER_APP_CUTOFF && next.issuedAt >= PURCHASE_ORDER_APP_CUTOFF
  );
}

/**
 * Gravar `next` sobre `current` (null: OC nova) autoriza a OC, reescreve
 * quando e por quem ela foi autorizada, ou muda o que foi autorizado. Apagar a autorização é desfazer, e
 * isso `compras.write` basta.
 */
export function writeAuthorizesPurchaseOrder(
  current: AuthorizationFields | null,
  next: AuthorizationFields
): boolean {
  if (!isAuthorized(next)) return false;
  if (!current || !isAuthorized(current)) return true;
  return (
    (next.authorizedAt !== undefined && next.authorizedAt !== current.authorizedAt) ||
    (next.authorizedBy !== undefined && next.authorizedBy !== current.authorizedBy) ||
    changesAuthorizedTerms(current, next) ||
    leavesHistoricalPeriod(current, next)
  );
}

/** OC da época da planilha: emitida antes da data de corte, antes e depois da escrita. */
export function isHistoricalPurchaseOrder(
  current: Pick<AuthorizationFields, "issuedAt"> | null,
  next: Pick<AuthorizationFields, "issuedAt">
): boolean {
  return (
    next.issuedAt < PURCHASE_ORDER_APP_CUTOFF &&
    (!current || current.issuedAt < PURCHASE_ORDER_APP_CUTOFF)
  );
}

export function assertCanAuthorizePurchaseOrder(user: Doc<"users">, number: string): void {
  if (!hasPermission(user, "compras.autorizar")) {
    throw forbidden(
      `Seu usuário não pode autorizar ordens de compra (OC ${number}). Peça a quem tem a permissão "Autorizar ordens de compra".`,
      "compras.autorizar"
    );
  }
}

/**
 * Recusa a escrita de create/update/upsert/bulkUpsert que autoriza a OC sem a
 * permissão. `historicalLoad`: o caminho de carga (upsert e bulkUpsert), em
 * que as OCs de antes da data de corte ficam dispensadas.
 */
export function assertMayWritePurchaseOrderAuthorization(
  user: Doc<"users">,
  current: AuthorizationFields | null,
  next: AuthorizationFields & { number: string },
  options: { historicalLoad: boolean }
): void {
  if (!writeAuthorizesPurchaseOrder(current, next)) return;
  if (options.historicalLoad && isHistoricalPurchaseOrder(current, next)) return;
  if (
    current &&
    isAuthorized(current) &&
    changesAuthorizedTerms(current, next) &&
    !hasPermission(user, "compras.autorizar")
  ) {
    throw forbidden(
      `A OC ${next.number} já está autorizada: mudar o valor, o fornecedor ou a obra pede a permissão "Autorizar ordens de compra". Sem ela, volte a OC para "Aguardando autorização", edite e peça a autorização de novo.`,
      "compras.autorizar"
    );
  }
  assertCanAuthorizePurchaseOrder(user, next.number);
}
