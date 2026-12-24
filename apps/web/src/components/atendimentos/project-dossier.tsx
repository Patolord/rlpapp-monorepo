import type { api } from "@rlpapp/backend/convex/_generated/api";
import { INVENTORY_REQUEST_STATUS_LABELS } from "@rlpapp/shared/estoque/requests";
import { formatCurrency, formatDate } from "@rlpapp/shared";
import {
  CONTRACT_DIRECTION_LABELS,
  MEDICAO_STATUS_LABELS,
  TAKEOFF_STATUS_LABELS,
} from "@rlpapp/shared/whatsapp/labels";
import type { FunctionReturnType } from "convex/server";

type Context = FunctionReturnType<typeof api.whatsapp.getContext>;

export function ProjectDossier({ history }: { history: NonNullable<Context["history"]> }) {
  return (
    <section className="space-y-4 bg-white px-6 py-4">
      <h3 className="text-sm text-slate-500">Histórico da obra</h3>
      {history.contractTotalCents !== null || history.paidTotalCents !== null ? (
        <section className="grid grid-cols-2 gap-2">
          {history.contractTotalCents !== null ? (
            <Stat label="Contratos" value={formatCurrency(history.contractTotalCents)} />
          ) : null}
          {history.paidTotalCents !== null ? (
            <Stat label="Medições pagas" value={formatCurrency(history.paidTotalCents)} />
          ) : null}
        </section>
      ) : null}

      {history.startDate || history.endDate ? (
        <p className="text-xs text-slate-500">
          {history.startDate ? `Início ${formatDate(history.startDate)}` : "Sem início"}
          {history.endDate ? ` · Término ${formatDate(history.endDate)}` : ""}
        </p>
      ) : null}

      <DossierList
        title="Contratos"
        empty="Nenhum contrato nesta obra."
        items={
          history.contracts?.map((contract) => ({
            id: contract._id,
            title: contract.title,
            meta: [
              contract.contractNumber,
              contract.direction ? CONTRACT_DIRECTION_LABELS[contract.direction] : null,
              formatCurrency(contract.valueCents),
              contract.signedAt ? formatDate(contract.signedAt) : null,
            ]
              .filter(Boolean)
              .join(" · "),
          })) ?? null
        }
      />
      <DossierList
        title="Medições"
        empty="Nenhuma medição."
        items={
          history.medicoes?.map((row) => ({
            id: row._id,
            title: `Medição nº ${row.sequence}`,
            meta: [
              MEDICAO_STATUS_LABELS[row.status] ?? row.status,
              formatCurrency(row.amountCents),
              formatDate(row.referenceDate),
            ].join(" · "),
          })) ?? null
        }
      />
      <DossierList
        title="Orçamentos (takeoffs)"
        empty="Nenhum orçamento publicado."
        items={
          history.takeoffs?.map((takeoff) => ({
            id: takeoff._id,
            title: takeoff.name,
            meta: [
              takeoff.status ? (TAKEOFF_STATUS_LABELS[takeoff.status] ?? takeoff.status) : null,
              takeoff.totalCents != null ? formatCurrency(takeoff.totalCents) : null,
              takeoff.publishedAt ? formatDate(takeoff.publishedAt) : null,
            ]
              .filter(Boolean)
              .join(" · "),
          })) ?? null
        }
      />
      <DossierList
        title="Cotações recentes"
        empty="Nenhuma cotação nesta obra."
        items={
          history.quotes?.map((quote) => ({
            id: quote._id,
            title: quote.supplierName ?? quote.reference ?? "Proposta",
            meta: formatDate(quote.receivedAt),
          })) ?? null
        }
      />
      <DossierList
        title="Pedidos de material"
        empty="Nenhum pedido de obra."
        items={
          history.requests?.map((request) => ({
            id: request._id,
            title: INVENTORY_REQUEST_STATUS_LABELS[request.displayStatus],
            meta: formatDate(request.createdAt),
          })) ?? null
        }
      />
    </section>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg bg-[#f0f3f8] px-3 py-2">
      <p className="text-[11px] uppercase tracking-wide text-slate-500">{label}</p>
      <p className="text-sm font-semibold tabular-nums">{value}</p>
    </div>
  );
}

function DossierList({
  title,
  empty,
  items,
}: {
  title: string;
  empty: string;
  /** null: o usuário não tem permissão para ver esta seção. */
  items: { id: string; title: string; meta: string }[] | null;
}) {
  if (!items) return null;
  return (
    <section className="space-y-1.5">
      <p className="text-[13px] font-medium text-slate-700">{title}</p>
      {items.length === 0 ? (
        <p className="text-xs text-muted-foreground">{empty}</p>
      ) : (
        <ul className="space-y-1.5">
          {items.map((item) => (
            <li key={item.id} className="rounded-md bg-[#f4f6fa] px-2.5 py-1.5">
              <p className="text-sm font-medium text-slate-800">{item.title}</p>
              {item.meta ? <p className="text-[11px] text-slate-500">{item.meta}</p> : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
