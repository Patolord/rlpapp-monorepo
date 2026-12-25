import { formatCurrency, formatDate, formatNumber } from "@rlpapp/shared/formatters";
import {
  formatRepairQuoteNumber,
  itemTotalCents,
  quoteTotalCents,
} from "@rlpapp/shared/manutencao/repairQuotes";

import type { PublicRepairQuote } from "@/lib/engenharia/repair-quotes";

/** O orçamento como o cliente lê: na página do link, na prévia do escritório e na impressão. */
export function QuoteDocument({
  quote,
}: {
  quote: Omit<PublicRepairQuote, "revision" | "decision">;
}) {
  return (
    <article className="space-y-5 rounded-xl border bg-white p-5 text-sm text-neutral-900 sm:p-6 print:rounded-none print:border-0 print:p-0">
      <header className="flex items-start justify-between gap-4">
        <div>
          <p className="text-xs text-neutral-500">RLP Engenharia</p>
          <h1 className="text-lg font-semibold">Orçamento de reparo</h1>
        </div>
        <div className="text-right text-xs text-neutral-500">
          <p className="text-sm font-semibold text-neutral-900 tabular-nums">
            {formatRepairQuoteNumber(quote.number)}
          </p>
          {quote.validUntil ? <p>Válido até {formatDate(quote.validUntil)}</p> : null}
        </div>
      </header>

      <dl className="grid gap-3 sm:grid-cols-2 print:grid-cols-2">
        <div>
          <dt className="text-xs text-neutral-500">Cliente</dt>
          <dd className="font-medium">{quote.customerName}</dd>
        </div>
        <div>
          <dt className="text-xs text-neutral-500">Encontrado na visita de</dt>
          <dd className="font-medium">{formatDate(quote.visitAt)}</dd>
        </div>
        {quote.address ? (
          <div className="sm:col-span-2 print:col-span-2">
            <dt className="text-xs text-neutral-500">Endereço</dt>
            <dd className="font-medium">{quote.address}</dd>
          </div>
        ) : null}
      </dl>

      <section className="space-y-2 border-t border-neutral-200 pt-4">
        <h2 className="font-semibold">O que encontramos</h2>
        <p className="whitespace-pre-wrap">{quote.problem}</p>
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
      </section>

      <section className="space-y-2 border-t border-neutral-200 pt-4">
        <h2 className="font-semibold">O que vamos fazer</h2>
        <ul className="divide-y divide-neutral-200">
          {quote.items.map((item, index) => (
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
        <p className="flex justify-between gap-4 border-t border-neutral-900 pt-3 text-lg font-semibold">
          <span>Total</span>
          <span className="tabular-nums">{formatCurrency(quoteTotalCents(quote.items))}</span>
        </p>
      </section>

      {quote.terms ? (
        <section className="space-y-2 border-t border-neutral-200 pt-4">
          <h2 className="font-semibold">Condições</h2>
          <p className="whitespace-pre-wrap">{quote.terms}</p>
        </section>
      ) : null}
    </article>
  );
}
