import { formatDate, formatTaxId } from "@rlpapp/shared/formatters";
import {
  competenceLabel,
  PMOC_FREQUENCY_LABELS,
  PMOC_RESULT_LABELS,
} from "@rlpapp/shared/manutencao/pmoc";
import { formatServiceOrderNumber } from "@rlpapp/shared/manutencao/serviceOrders";
import type { ReactNode } from "react";

import {
  reportByEquipment,
  type EquipmentReport,
  type ReportedPlan,
  type ReportedVisit,
} from "@/lib/engenharia/pmoc";
import { cn } from "@/lib/utils";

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
            <th scope="row" className={cn(CELL, "w-48 font-normal max-sm:w-28 text-neutral-600")}>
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
  plan: ReportedPlan;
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

/** O relatório com os campos do Anexo I da Portaria 3.523/98 do Ministério da Saúde. */
export function PlanReportDocument({
  plan,
  visits,
  from,
  to,
}: {
  plan: ReportedPlan;
  visits: ReportedVisit[];
  from: string;
  to: string;
}) {
  const months = [
    ...new Set(visits.flatMap(({ order }) => (order.competence ? [order.competence] : []))),
  ].sort();
  const equipment = reportByEquipment(plan.activities, visits);
  const covered = plan.equipment.filter((item) => item.active);

  return (
    <article className="space-y-5 rounded-xl border bg-white p-6 text-xs text-neutral-900 max-sm:p-4 print:rounded-none print:border-0 print:p-0 print:text-[10px]">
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
        <div className="overflow-x-auto print:overflow-visible">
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
        </div>
      </Block>
      <Block title="5. Visitas executadas">
        {visits.length === 0 ? (
          <p>Nenhuma visita concluída no período.</p>
        ) : (
          <div className="overflow-x-auto print:overflow-visible">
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
          </div>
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
