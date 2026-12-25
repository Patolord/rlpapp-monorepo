import { formatCurrency, formatDate, formatNumber } from "@rlpapp/shared/formatters";
import {
  itemTotalCents,
  repairItemGroups,
  repairQuoteName,
  repairQuotePriceCents,
} from "@rlpapp/shared/manutencao/repairQuotes";

import type { ReactNode } from "react";

import type { PublicRepairQuote } from "@/lib/engenharia/repair-quotes";

/** O orçamento como o cliente lê: na página do link, na prévia do escritório e na impressão. */
export function QuoteDocument({
  quote,
}: {
  quote: Omit<PublicRepairQuote, "revision" | "decision">;
}) {
  const conditions = [
    { label: "Prazo", text: quote.leadTime },
    { label: "Pagamento", text: quote.payment },
    { label: "Garantia", text: quote.warranty },
    { label: "Outras condições", text: quote.terms },
  ].filter((condition) => condition.text);
  return (
    <article className="space-y-5 rounded-xl border bg-white p-5 text-sm text-neutral-900 sm:p-6 print:rounded-none print:border-0 print:p-0">
      <header className="flex items-start justify-between gap-4">
        <div>
          <p className="text-xs text-neutral-500">RLP Engenharia</p>
          <h1 className="text-lg font-semibold">Orçamento de reparo</h1>
        </div>
        <div className="text-right text-xs text-neutral-500">
          <p className="text-sm font-semibold text-neutral-900 tabular-nums">
            {repairQuoteName(quote)}
          </p>
          {quote.validUntil ? <p>Válido até {formatDate(quote.validUntil)}</p> : null}
        </div>
      </header>

      <dl className="grid gap-3 sm:grid-cols-2 print:grid-cols-2">
        <div>
          <dt className="text-xs text-neutral-500">Cliente</dt>
          <dd className="font-medium">{quote.customerName}</dd>
        </div>
        {quote.visitAt ? (
          <div>
            <dt className="text-xs text-neutral-500">Encontrado na visita de</dt>
            <dd className="font-medium">{formatDate(quote.visitAt)}</dd>
          </div>
        ) : null}
        {quote.address ? (
          <div className="sm:col-span-2 print:col-span-2">
            <dt className="text-xs text-neutral-500">Endereço</dt>
            <dd className="font-medium">{quote.address}</dd>
          </div>
        ) : null}
        {quote.equipment ? (
          <div className="sm:col-span-2 print:col-span-2">
            <dt className="text-xs text-neutral-500">Equipamento</dt>
            <dd className="font-medium">{quote.equipment}</dd>
          </div>
        ) : null}
      </dl>

      {quote.problem || quote.photos.length > 0 ? (
        <Section title={quote.visitAt ? "O que encontramos" : "O que foi pedido"}>
          {quote.problem ? <p className="whitespace-pre-wrap">{quote.problem}</p> : null}
          {quote.photos.length > 0 ? (
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 print:grid-cols-4">
              {quote.photos.map((photo, index) => (
                <a key={photo._id} href={photo.url} target="_blank" rel="noreferrer">
                  <img
                    src={photo.url}
                    alt={`Foto ${index + 1} do problema`}
                    className="aspect-square w-full rounded-md border object-cover"
                  />
                </a>
              ))}
            </div>
          ) : null}
        </Section>
      ) : null}

      <Section title="O que vamos fazer">
        {quote.service ? <p className="whitespace-pre-wrap">{quote.service}</p> : null}
        {quote.pricing === "items" ? <PricedItems items={quote.items} /> : null}
        <p className="flex justify-between gap-4 border-t border-neutral-900 pt-3 text-lg font-semibold">
          <span>{quote.pricing === "closed" ? "Preço total" : "Total"}</span>
          <span className="tabular-nums">{formatCurrency(repairQuotePriceCents(quote))}</span>
        </p>
        {quote.pricing === "closed" ? (
          <p className="text-xs text-neutral-500">
            Preço fechado, com materiais, mão de obra e impostos.
          </p>
        ) : null}
      </Section>

      {quote.clientProvides ? (
        <Section title="Por conta do cliente">
          <p className="whitespace-pre-wrap">{quote.clientProvides}</p>
        </Section>
      ) : null}

      {conditions.length > 0 ? (
        <Section title="Condições">
          <dl className="space-y-2">
            {conditions.map(({ label, text }) => (
              <div key={label} className="break-inside-avoid">
                <dt className="text-xs text-neutral-500">{label}</dt>
                <dd className="whitespace-pre-wrap">{text}</dd>
              </div>
            ))}
          </dl>
        </Section>
      ) : null}
    </article>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-2 border-t border-neutral-200 pt-4">
      <h2 className="text-base font-semibold">{title}</h2>
      {children}
    </section>
  );
}

function PricedItems({ items }: { items: PublicRepairQuote["items"] }) {
  return repairItemGroups(items).map((group) => (
    <div key={group.label ?? "itens"}>
      {group.label ? (
        <p className="flex justify-between gap-4 pt-2 text-xs font-medium text-neutral-500">
          <span>{group.label}</span>
          <span className="tabular-nums">{formatCurrency(group.totalCents)}</span>
        </p>
      ) : null}
      <ul className="divide-y divide-neutral-200">
        {group.items.map((item, index) => (
          <li key={index} className="flex break-inside-avoid justify-between gap-4 py-2">
            <div>
              <p className="font-medium">{item.description}</p>
              <p className="text-xs text-neutral-500 tabular-nums">
                {formatNumber(item.quantity)} {item.unit} × {formatCurrency(item.unitCents ?? 0)}
              </p>
            </div>
            <p className="shrink-0 font-medium tabular-nums">
              {formatCurrency(itemTotalCents(item))}
            </p>
          </li>
        ))}
      </ul>
    </div>
  ));
}
