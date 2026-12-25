import {
  formatServiceOrderNumber,
  SERVICE_ORDER_TYPE_LABELS,
} from "@rlpapp/shared/manutencao/serviceOrders";

import type { ServiceOrderDetail } from "./service-orders";

// Mensagem do relatório ao cliente. O app só abre o WhatsApp ou o e-mail com o
// texto pronto: quem aperta enviar é a pessoa.

export function reportUrl(origin: string, token: string): string {
  return `${origin}/relatorio/${token}`;
}

/** Texto sugerido, que a pessoa revisa antes de enviar. */
export function reportMessage(
  order: Pick<ServiceOrderDetail, "number" | "type" | "date" | "address" | "pendingNote" | "pendingOpen">,
  url: string
): string {
  const day = new Date(order.date).toLocaleDateString("pt-BR");
  const place = order.address ? ` em ${order.address}` : "";
  return [
    `Olá! A visita da RLP Engenharia do dia ${day}${place} foi concluída (${SERVICE_ORDER_TYPE_LABELS[order.type]}, ${formatServiceOrderNumber(order.number)}).`,
    order.pendingOpen && order.pendingNote ? `Ficou pendente: ${order.pendingNote}` : null,
    `O relatório completo está aqui:\n${url}`,
  ]
    .filter(Boolean)
    .join("\n\n");
}

/** Número para o wa.me, com o código do Brasil; `null` quando não parece um telefone. */
export function whatsAppNumber(phone: string): string | null {
  const international = phone.trim().startsWith("+");
  const digits = phone.replace(/\D/g, "").replace(/^0+/, "");
  if (international) return digits.length >= 8 && digits.length <= 15 ? digits : null;
  if (digits.length === 10 || digits.length === 11) return `55${digits}`;
  return /^55\d{10,11}$/.test(digits) ? digits : null;
}

export function whatsAppUrl(number: string, text: string): string {
  return `https://wa.me/${number}?text=${encodeURIComponent(text)}`;
}

export function mailtoUrl(email: string, subject: string, body: string): string {
  // O e-mail quer CRLF entre as linhas (RFC 6068).
  const text = body.replace(/\n/g, "\r\n");
  return `mailto:${encodeURIComponent(email)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(text)}`;
}
