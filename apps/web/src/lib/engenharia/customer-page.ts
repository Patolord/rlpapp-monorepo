import type { api } from "@rlpapp/backend/convex/_generated/api";
import { repairQuoteStatus, type RepairQuoteStatus } from "@rlpapp/shared/manutencao/repairQuotes";
import type { FunctionReturnType } from "convex/server";

import { clockTime, matchesSearch } from "./service-orders";

// Página do cliente: o que a página pública e a tela do escritório dividem.

export type CustomerPage = NonNullable<FunctionReturnType<typeof api.customerPages.open>>;
export type CustomerPageVisit = CustomerPage["visits"][number];
export type CustomerPageRequest = CustomerPage["requests"][number];
export type CustomerPageQuote = CustomerPage["quotes"][number];
export type CustomerLinkRow = FunctionReturnType<typeof api.customerLinks.list>[number];
export type CustomerRequestRow = FunctionReturnType<
  typeof api.customerLinks.requests
>["open"][number];

/** Abas da página do cliente, como aparecem em `?aba=`. */
export const CUSTOMER_PAGE_TABS = [
  "visitas",
  "pmoc",
  "orcamentos",
  "equipamentos",
  "pedidos",
] as const;
export type CustomerPageTab = (typeof CUSTOMER_PAGE_TABS)[number];
export type CustomerPageSearch = { aba?: CustomerPageTab; local?: string };

export function parseCustomerPageSearch(search: Record<string, unknown>): CustomerPageSearch {
  return {
    aba: CUSTOMER_PAGE_TABS.find((tab) => tab === search.aba),
    local: typeof search.local === "string" ? search.local : undefined,
  };
}

/** Abas da tela do escritório, como aparecem em `?aba=`. */
export const CUSTOMER_LINK_TABS = ["links", "pedidos"] as const;
export type CustomerLinkTab = (typeof CUSTOMER_LINK_TABS)[number];

export function customerPageUrl(origin: string, token: string): string {
  return `${origin}/cliente/${token}`;
}

/** Texto sugerido, que a pessoa revisa antes de enviar. */
export function customerPageMessage(
  link: Pick<CustomerLinkRow, "customerName" | "siteName" | "expiresAt">,
  url: string
): string {
  return [
    `Olá! Esta é a página de ${link.siteName ?? link.customerName} na RLP Engenharia. Nela você acompanha as visitas de manutenção, os relatórios de PMOC e os equipamentos, e pode pedir um atendimento.`,
    url,
    `O link é só seu e vale até ${new Date(link.expiresAt).toLocaleDateString("pt-BR")}. Quem tiver o endereço vê a página, então não o encaminhe.`,
  ].join("\n\n");
}

/** "quarta-feira, 20 de janeiro", com a hora só quando ela foi combinada. */
export function visitDay(visit: { date: number; fixedTime?: boolean }): string {
  const day = new Date(visit.date).toLocaleDateString("pt-BR", {
    weekday: "long",
    day: "numeric",
    month: "long",
  });
  return visit.fixedTime ? `${day}, às ${clockTime(visit.date)}` : day;
}

/** Visitas por ano, do mais novo para o mais antigo, na ordem em que vieram. */
export function visitsByYear(
  visits: CustomerPageVisit[]
): Array<{ year: number; visits: CustomerPageVisit[] }> {
  const years = new Map<number, CustomerPageVisit[]>();
  for (const visit of visits) {
    const year = new Date(visit.date).getFullYear();
    years.set(year, [...(years.get(year) ?? []), visit]);
  }
  return [...years].map(([year, inYear]) => ({ year, visits: inYear }));
}

/** A situação de um orçamento que já chegou ao cliente. */
export function customerQuoteStatus(quote: CustomerPageQuote, now: number): RepairQuoteStatus {
  return repairQuoteStatus({ ...quote, discardedAt: null }, now);
}

export function quotesToAnswer(quotes: CustomerPageQuote[], now: number): number {
  return quotes.filter((quote) => customerQuoteStatus(quote, now) === "sent").length;
}

export const REQUEST_PROGRESS_LABELS: Record<CustomerPageRequest["progress"], string> = {
  received: "Recebido",
  scheduled: "Visita agendada",
  in_progress: "Técnico no local",
  done: "Atendido",
  closed: "Encerrado",
};

export const REQUEST_PROGRESS_VARIANT = {
  received: "neutral",
  scheduled: "info",
  in_progress: "warning",
  done: "success",
  closed: "muted",
} as const satisfies Record<CustomerPageRequest["progress"], string>;

export const LINK_STATE_LABELS: Record<CustomerLinkRow["state"], string> = {
  active: "Ativo",
  expired: "Vencido",
  revoked: "Desativado",
};

export const LINK_STATE_VARIANT = {
  active: "success",
  expired: "warning",
  revoked: "muted",
} as const satisfies Record<CustomerLinkRow["state"], string>;

export function searchCustomerLinks(links: CustomerLinkRow[], term: string): CustomerLinkRow[] {
  return links.filter((link) =>
    matchesSearch([link.customerName, link.siteName, link.label], term)
  );
}

/** O que a OS aberta a partir do pedido já traz escrito para o técnico. */
export function requestDescription(request: CustomerRequestRow): string {
  return [
    request.text,
    request.equipmentLabel ? `Equipamento: ${request.equipmentLabel}` : null,
    `Pedido por ${request.contactName}, ${request.contactPhone}`,
  ]
    .filter(Boolean)
    .join("\n\n");
}
