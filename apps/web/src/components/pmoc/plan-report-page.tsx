import { api } from "@rlpapp/backend/convex/_generated/api";
import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";
import { formatDate, formatTaxId } from "@rlpapp/shared/formatters";
import {
  competenceLabel,
  competencesBetween,
  PMOC_FREQUENCY_LABELS,
  PMOC_RESULT_LABELS,
} from "@rlpapp/shared/manutencao/pmoc";
import { formatServiceOrderNumber } from "@rlpapp/shared/manutencao/serviceOrders";
import { EmptyState, LoadingState } from "@rlpapp/ui/web";
import { Link } from "@tanstack/react-router";
import { useQuery } from "convex/react";
import { ArrowLeft, Printer } from "lucide-react";
import { useState, type ReactNode } from "react";

import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  currentCompetence,
  defaultReportPeriod,
  reportByEquipment,
  type EquipmentReport,
  type PlanDetail,
} from "@/lib/engenharia/pmoc";
import { cn } from "@/lib/utils";

const MAX_MONTHS = 12;
const CELL = "border border-neutral-300 px-2 py-1 text-left align-top";

function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h3 className="text-sm font-semibold">{title}</h3>
      {children}
    </section>
  );
}

function Facts({ rows }: { rows: Array<[string, string | null]> }) {
  return (
    <table className="w-full border-collapse">
      <tbody>
        {rows.map(([label, value]) => (
          <tr key={label}>
            <th scope="row" className={cn(CELL, "w-48 font-normal text-neutral-600")}>
              {label}
            </th>
            <td className={cn(CELL, "font-medium")}>{value ?? "Não informado"}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function EquipmentMatrix({
  report,
  months,
  plan,
}: {
  report: EquipmentReport;
  months: string[];
  plan: PlanDetail;
}) {
  return (
    <div className="space-y-1.5">
      <p className="font-semibold break-after-avoid">
        {report.label}
        {report.environment ? (
          <span className="font-normal text-neutral-600"> · {report.environment}</span>
        ) : null}
      </p>
      <div className="overflow-x-auto print:overflow-visible">
        <table className="w-full border-collapse">
          <thead>
            <tr>
              <th className={CELL}>Atividade</th>
              <th className={CELL}>Periodicidade</th>
              {months.map((month) => (
                <th key={month} className={cn(CELL, "text-center tabular-nums")}>
                  {competenceLabel(month)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {report.activities.map((activity) => {
              const interval = plan.activities.find(
                (item) => item.id === activity.id && item.label === activity.label
              )?.frequency;
              return (
                <tr key={`${activity.id} ${activity.label}`} className="break-inside-avoid">
                  <td className={CELL}>{activity.label}</td>
                  <td className={CELL}>{interval ? PMOC_FREQUENCY_LABELS[interval] : "–"}</td>
                  {months.map((month) => {
                    const result = activity.results.get(month);
                    return (
                      <td
                        key={month}
                        className={cn(
                          CELL,
                          "text-center",
                          result === "no" && "font-semibold text-red-700"
                        )}
                      >
                        {result ? PMOC_RESULT_LABELS[result] : ""}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {report.notes.map((note) => (
        <p key={note.competence}>
          <span className="text-neutral-600">{competenceLabel(note.competence)}:</span> {note.text}
        </p>
      ))}
    </div>
  );
}

function ReportDocument({ plan, from, to }: { plan: PlanDetail; from: string; to: string }) {
  const visits = useQuery(api.maintenancePlans.report, { planId: plan._id, from, to });
  if (visits === undefined) return <LoadingState />;
  const months = [
    ...new Set(visits.flatMap(({ order }) => (order.competence ? [order.competence] : []))),
  ].sort();
  const equipment = reportByEquipment(plan.activities, visits);
  const covered = plan.equipment.filter((item) => item.active);

  return (
    <article className="space-y-5 rounded-xl border bg-white p-6 text-xs text-neutral-900 print:rounded-none print:border-0 print:p-0 print:text-[10px]">
      <header>
        <p className="text-neutral-600">RLP Engenharia</p>
        <h2 className="text-lg font-semibold">Plano de Manutenção, Operação e Controle (PMOC)</h2>
        <p>
          {plan.customerName}, de {competenceLabel(from)} a {competenceLabel(to)}
        </p>
      </header>

      <Block title="1. Ambiente climatizado">
        <Facts
          rows={[
            ["Unidade", plan.name],
            ["Endereço", plan.address],
          ]}
        />
      </Block>
      <Block title="2. Proprietário, locatário ou preposto">
        <Facts
          rows={[
            ["Nome ou razão social", plan.customerName],
            ["CNPJ ou CPF", formatTaxId(plan.customerTaxId)],
          ]}
        />
      </Block>
      <Block title="3. Responsável técnico">
        <Facts
          rows={[
            ["Nome", plan.responsibleName],
            ["Registro no conselho", plan.responsibleRegistry],
            ["ART ou TRT", plan.responsibleArt],
            [
              "Vigência do plano",
              `${competenceLabel(plan.startCompetence)} a ${competenceLabel(plan.endCompetence)}`,
            ],
          ]}
        />
      </Block>
      <Block title="4. Ambientes e equipamentos">
        <table className="w-full border-collapse">
          <thead>
            <tr>
              {["Identificação", "Equipamento", "Ambiente", "Capacidade"].map((label) => (
                <th key={label} className={CELL}>
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {covered.map((item) => (
              <tr key={item._id} className="break-inside-avoid">
                <td className={CELL}>{item.tag}</td>
                <td className={CELL}>{item.description}</td>
                <td className={CELL}>{item.environment ?? "–"}</td>
                <td className={CELL}>{item.capacity ?? "–"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Block>
      <Block title="5. Visitas executadas">
        {visits.length === 0 ? (
          <p>Nenhuma visita concluída no período.</p>
        ) : (
          <table className="w-full border-collapse">
            <thead>
              <tr>
                {["Mês", "OS", "Data de execução", "Executado por", "Pendência"].map((label) => (
                  <th key={label} className={CELL}>
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {visits.map(({ order }) => (
                <tr key={order._id} className="break-inside-avoid">
                  <td className={CELL}>
                    {order.competence ? competenceLabel(order.competence) : "–"}
                  </td>
                  <td className={CELL}>{formatServiceOrderNumber(order.number)}</td>
                  <td className={CELL}>{formatDate(order.date)}</td>
                  <td className={CELL}>{order.technicianName ?? "–"}</td>
                  <td className={CELL}>{order.pendingNote ?? "–"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Block>
      {equipment.length > 0 ? (
        <Block title="6. Atividades por equipamento">
          <div className="space-y-5">
            {equipment.map((report) => (
              <EquipmentMatrix
                key={report.equipmentId}
                report={report}
                months={months}
                plan={plan}
              />
            ))}
          </div>
        </Block>
      ) : null}
      {plan.notes ? (
        <Block title="Observações e recomendações">
          <p className="whitespace-pre-wrap">{plan.notes}</p>
        </Block>
      ) : null}
      <div className="flex break-inside-avoid gap-10 pt-12">
        <p className="flex-1 border-t border-neutral-500 pt-1 text-center">
          {plan.responsibleName}
          <br />
          Responsável técnico · {plan.responsibleRegistry}
        </p>
        <p className="flex-1 border-t border-neutral-500 pt-1 text-center">
          Aprovado por
          <br />
          {plan.customerName}
        </p>
      </div>
    </article>
  );
}

/**
 * Relatório do PMOC para imprimir ou salvar em PDF, com os campos do Anexo I da
 * Portaria 3.523/98 do Ministério da Saúde.
 */
export function PlanReportPage({ planId }: { planId: string }) {
  const plan = useQuery(api.maintenancePlans.get, { planId: planId as Id<"maintenancePlans"> });
  const [chosen, setChosen] = useState<{ from: string; to: string } | null>(null);

  if (plan === undefined) return <LoadingState />;
  if (plan === null) return <EmptyState title="Plano de PMOC não encontrado" />;

  const { from, to } = chosen ?? defaultReportPeriod(plan, currentCompetence());
  const length = from && to ? competencesBetween(from, to).length : 0;
  const valid = length >= 1 && length <= MAX_MONTHS;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3 print:hidden">
        <div className="flex items-center gap-3">
          <Link
            to="/engenharia/pmoc/$planId"
            params={{ planId }}
            aria-label="Voltar para o plano"
            className={buttonVariants({ variant: "ghost", size: "icon" })}
          >
            <ArrowLeft />
          </Link>
          <h1 className="text-xl font-bold">Relatório do PMOC</h1>
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <div className="space-y-1">
            <Label htmlFor="report-from">De</Label>
            <Input
              id="report-from"
              type="month"
              value={from}
              onChange={(event) => setChosen({ from: event.target.value, to })}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="report-to">Até</Label>
            <Input
              id="report-to"
              type="month"
              value={to}
              onChange={(event) => setChosen({ from, to: event.target.value })}
            />
          </div>
          <Button disabled={!valid} onClick={() => window.print()}>
            <Printer />
            Imprimir ou PDF
          </Button>
        </div>
      </div>
      {valid ? (
        <ReportDocument plan={plan} from={from} to={to} />
      ) : (
        <p className="text-sm text-amber-700">Escolha um período de 1 a {MAX_MONTHS} meses.</p>
      )}
    </div>
  );
}
