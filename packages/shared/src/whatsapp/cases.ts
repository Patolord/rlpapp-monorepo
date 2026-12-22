/**
 * Atendimento com protocolo: o pedido que saiu de uma conversa do WhatsApp e
 * precisa de responsável e prazo. Rótulos e textos iguais no backend e no web.
 */

export type WhatsappCaseStatus = "open" | "closed";

export const WHATSAPP_CASE_STATUS_LABELS: Record<WhatsappCaseStatus, string> = {
  open: "Em aberto",
  closed: "Encerrado",
};

export type WhatsappCaseEventKind =
  | "opened"
  | "transferred"
  | "updated"
  | "closed"
  | "reopened"
  | "order_created"
  | "customer_notified"
  | "emailed";

export const WHATSAPP_CASE_EVENT_LABELS: Record<WhatsappCaseEventKind, string> = {
  opened: "Atendimento aberto",
  transferred: "Passado para outra pessoa",
  updated: "Dados ou prazo alterados",
  closed: "Atendimento encerrado",
  reopened: "Atendimento reaberto",
  order_created: "Ordem de serviço gerada",
  customer_notified: "Cliente avisado no WhatsApp",
  emailed: "Conversa enviada por email",
};

/** "RLP-2026-00123": a numeração recomeça a cada ano. */
export function formatProtocol(year: number, number: number): string {
  return `RLP-${year}-${String(number).padStart(5, "0")}`;
}

export function caseOpenedMessage(protocol: string): string {
  return `Seu atendimento foi registrado sob o protocolo ${protocol}.`;
}

export function caseClosedMessage(protocol: string, resolution: string): string {
  return `O atendimento ${protocol} foi encerrado.\n\n${resolution}`;
}

export function isCaseOverdue(
  row: { status: WhatsappCaseStatus; dueAt: number },
  now: number
): boolean {
  return row.status === "open" && row.dueAt <= now;
}
