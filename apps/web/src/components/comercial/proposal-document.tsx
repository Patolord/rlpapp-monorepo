import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";
import { formatCurrency, formatDate, formatNumber } from "@rlpapp/shared";

import { useTakeoffDetail } from "@/hooks/use-takeoff-detail";
import { proposalQuantities } from "@/lib/comercial/quantities";

import { TERM_FIELDS, type Proposal } from "./labels";

/** A proposta como o cliente recebe: sem custo, BDI nem preço por item. */
export function ProposalDocument({
  proposal,
  showQuantities,
}: {
  proposal: Proposal;
  showQuantities: boolean;
}) {
  // Aprovada, mostra o que foi fechado; antes, o que foi orçado.
  const lines = proposal.approval
    ? proposal.approval.sheets.map(({ name, saleCents }) => ({ name, cents: saleCents }))
    : proposal.sheets.map(({ name, proposalCents }) => ({ name, cents: proposalCents }));
  const facts = [
    ["Proposta", proposal.proposalNumber],
    ["Data", proposal.publishedAt ? formatDate(proposal.publishedAt) : null],
    ["Cliente", proposal.client],
    ["Obra", proposal.site ?? proposal.name],
  ].filter(([, value]) => value);
  const terms = TERM_FIELDS.filter(({ key }) => proposal.terms[key]);

  return (
    <article className="print-root rounded-lg border bg-white p-6 text-slate-900 sm:p-10">
      <header className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between sm:gap-6 print:flex-row print:justify-between border-b-2 border-slate-900 pb-5">
        <div className="flex items-center gap-3">
          <img src="/logo.jpg" alt="" className="h-14 w-auto" />
          <span className="text-lg font-bold">RLP Engenharia</span>
        </div>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
          {facts.map(([label, value]) => (
            <div key={label} className="contents">
              <dt className="text-slate-500">{label}</dt>
              <dd className="font-medium">{value}</dd>
            </div>
          ))}
        </dl>
      </header>

      <h2 className="mt-8 text-lg font-bold">Proposta comercial</h2>
      <table className="mt-3 w-full text-sm">
        <thead>
          <tr className="border-b border-slate-300 text-left text-slate-500">
            <th className="py-2 font-medium">Fornecimento de material e mão de obra</th>
            <th className="py-2 text-right font-medium">Valor</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((line) => (
            <tr key={line.name} className="border-b border-slate-200">
              <td className="py-2.5">{line.name}</td>
              <td className="py-2.5 text-right tabular-nums">{formatCurrency(line.cents)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="text-base font-bold">
            <td className="py-3">Total</td>
            <td className="py-3 text-right tabular-nums">{formatCurrency(proposal.totalCents)}</td>
          </tr>
        </tfoot>
      </table>

      {terms.length > 0 ? (
        <section className="mt-6 space-y-4">
          {terms.map(({ key, label }) => (
            <div key={key} className="print-block">
              <h3 className="text-sm font-bold">{label}</h3>
              <p className="mt-1 text-sm whitespace-pre-line text-slate-700">{proposal.terms[key]}</p>
            </div>
          ))}
        </section>
      ) : null}

      {showQuantities ? (
        <Quantities takeoffId={proposal.takeoffId} sheetNames={lines.map((line) => line.name)} />
      ) : null}
    </article>
  );
}

function Quantities({
  takeoffId,
  sheetNames,
}: {
  takeoffId: Id<"takeoffs">;
  sheetNames: string[];
}) {
  const detail = useTakeoffDetail(takeoffId);
  if (!detail) return <p className="mt-8 text-sm text-slate-500">Carregando os quantitativos…</p>;
  return (
    <section className="mt-8 space-y-5">
      <h2 className="text-lg font-bold">Quantitativos</h2>
      {proposalQuantities(detail.items, sheetNames).map((sheet) => (
        <div key={sheet.name}>
          <h3 className="text-sm font-bold">{sheet.name}</h3>
          <table className="mt-1 w-full text-sm">
            <tbody>
              {sheet.items.map((item) => (
                <tr key={item.key} className="border-b border-slate-200">
                  <td className="py-1.5 pr-4">{item.description}</td>
                  <td className="py-1.5 text-right whitespace-nowrap tabular-nums">
                    {formatNumber(item.quantity)} {item.unit}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
    </section>
  );
}
