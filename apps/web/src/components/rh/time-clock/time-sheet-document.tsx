import type { api } from "@rlpapp/backend/convex/_generated/api";
import { formatTaxId } from "@rlpapp/shared/formatters";
import { formatMinute } from "@rlpapp/shared/rh/pontoDay";
import { WEEKDAY_SHORT_LABELS } from "@rlpapp/shared/rh/timeClockReminders";
import {
  describeContractual,
  describeTreatedPairs,
  describeWeekly,
  formatSheetDate,
  formatSheetDateTime,
  TIME_SHEET_STATUS_LABEL,
  timeSheetMonthLabel,
  treatmentNotes,
} from "@rlpapp/shared/rh/timeSheet";
import { formatDuration } from "@rlpapp/shared/rh/workSchedules";
import type { FunctionReturnType } from "convex/server";
import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

export type TimeSheetView = FunctionReturnType<typeof api.timeClockSheet.getSheet>;

/**
 * O espelho de ponto como documento: a mesma ordem e os mesmos textos do PDF
 * (`timeClockSheetPdf.ts`), pensado para a tela e para a impressão em A4
 * deitado. `issuedAt` é a data de emissão (a hora em que a página abriu).
 */
export function TimeSheetDocument({
  view,
  issuedAt,
  workerActions,
}: {
  view: TimeSheetView;
  issuedAt: number;
  /** Ações do RH ao lado dos dados do trabalhador (some na impressão). */
  workerActions?: ReactNode;
}) {
  const { sheet, employer, worker } = view;
  return (
    <article className="time-sheet mx-auto w-full max-w-[1120px] bg-white px-8 py-7 text-[13px] text-neutral-900 shadow-sm ring-1 ring-neutral-200 print:max-w-none print:p-0 print:text-[10px] print:shadow-none print:ring-0">
      <header className="flex items-baseline justify-between gap-4 border-b border-neutral-300 pb-3">
        <div>
          <h2 className="text-xl font-semibold tracking-tight">Espelho de Ponto Eletrônico</h2>
          <p className="mt-1 text-neutral-600">
            <Field label="Período">
              {formatSheetDate(sheet.from)} a {formatSheetDate(sheet.to)}
            </Field>
            <span className="mx-3 text-neutral-300">|</span>
            <Field label="Emitido em">{formatSheetDateTime(issuedAt)}</Field>
          </p>
        </div>
        <p className="text-lg font-semibold tabular-nums">{timeSheetMonthLabel(sheet.year, sheet.month)}</p>
      </header>

      <section className="grid gap-x-10 gap-y-3 border-b border-neutral-300 py-3 md:grid-cols-2 print:grid-cols-2">
        <div className="space-y-0.5">
          <Eyebrow>Empregador</Eyebrow>
          {employer ? (
            <>
              <p>
                <Field label="Nome">{employer.name}</Field>
              </p>
              <p>
                <Field label={employer.document.length === 14 ? "CNPJ" : "CPF"}>
                  {formatTaxId(employer.document)}
                </Field>
                {employer.cnoOrCaepf ? (
                  <>
                    <span className="mx-2 text-neutral-300">·</span>
                    <Field label={employer.cnoOrCaepf.length === 12 ? "CNO" : "CAEPF"}>
                      {employer.cnoOrCaepf}
                    </Field>
                  </>
                ) : null}
              </p>
            </>
          ) : (
            <p className="text-amber-700">Identificação do empregador não informada</p>
          )}
        </div>
        <div className="space-y-0.5">
          <div className="flex items-center justify-between gap-2">
            <Eyebrow>Trabalhador</Eyebrow>
            {workerActions ? <div className="print:hidden">{workerActions}</div> : null}
          </div>
          <p>
            <Field label="Nome">{worker.name}</Field>
          </p>
          <p>
            <Field label="CPF">{formatTaxId(worker.cpf) ?? <Missing />}</Field>
            <span className="mx-2 text-neutral-300">·</span>
            <Field label="Admissão">
              {worker.admissionDate ? formatSheetDate(worker.admissionDate) : <Missing />}
            </Field>
          </p>
          <p>
            <Field label="Cargo/função">{worker.jobTitle ?? <Missing />}</Field>
          </p>
        </div>
        <div className="space-y-0.5 md:col-span-2 print:col-span-2">
          <Eyebrow>Horário e jornada contratual</Eyebrow>
          <p>
            {view.scheduleNames.length > 0 ? (
              <span className="font-medium">{view.scheduleNames.join(", ")}: </span>
            ) : null}
            {describeWeekly(sheet.weekly)}
          </p>
        </div>
      </section>

      <div className="overflow-x-auto print:overflow-visible">
        <table className="w-full min-w-[900px] border-collapse print:min-w-0">
          <thead>
            <tr className="border-b border-neutral-300 text-left text-xs font-semibold text-neutral-700">
              <th className="py-2 pr-3">Data</th>
              <th className="py-2 pr-3">Dia</th>
              <th className="py-2 pr-3">Horário contratual</th>
              <th className="py-2 pr-3">Marcações registradas (NSR)</th>
              <th className="py-2 pr-3">Marcações tratadas</th>
              <th className="py-2 pr-3 text-right">Jornada</th>
              <th className="py-2">Situação</th>
            </tr>
          </thead>
          <tbody className="tabular-nums">
            {sheet.days.map((day) => {
              const notes = [...treatmentNotes(day), ...day.flags];
              const muted = day.status === "future";
              return (
                <tr
                  key={day.date}
                  className={cn(
                    "break-inside-avoid border-b border-neutral-200 align-top",
                    muted && "text-neutral-400",
                    day.dayOff && !muted && "bg-neutral-50 print:bg-transparent"
                  )}
                >
                  <td className="py-1.5 pr-3 whitespace-nowrap">{formatSheetDate(day.date)}</td>
                  <td className="py-1.5 pr-3">{WEEKDAY_SHORT_LABELS[day.weekday]}</td>
                  <td className="py-1.5 pr-3 whitespace-nowrap">{describeContractual(day.contractual)}</td>
                  <td className="py-1.5 pr-3">
                    {day.original.map((item) => (
                      <span key={item.nsr} className="mr-2.5 inline-block whitespace-nowrap">
                        {formatMinute(item.minute)}
                        <span className="ml-0.5 text-[11px] text-neutral-500 print:text-[8px]">({item.nsr})</span>
                      </span>
                    ))}
                    {notes.length > 0 ? (
                      <ul className="mt-0.5 space-y-0.5 text-xs text-neutral-500 print:text-[8px]">
                        {notes.map((note) => (
                          <li key={note}>{note}</li>
                        ))}
                      </ul>
                    ) : null}
                  </td>
                  <td className="py-1.5 pr-3 whitespace-nowrap">{describeTreatedPairs(day.marks)}</td>
                  <td className="py-1.5 pr-3 text-right font-semibold">
                    {day.workedMinutes > 0 ? formatDuration(day.workedMinutes) : ""}
                  </td>
                  <td className={cn("py-1.5", day.status === "pending" && "font-medium text-amber-700")}>
                    {TIME_SHEET_STATUS_LABEL[day.status]}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <footer className="mt-4 space-y-2">
        <dl className="flex flex-wrap gap-x-8 gap-y-1 font-semibold">
          <Total label="Jornada realizada no mês" value={formatDuration(sheet.totals.workedMinutes)} />
          <Total label="Jornada contratual no mês" value={formatDuration(sheet.totals.contractualMinutes)} />
          <Total label="Dias trabalhados" value={sheet.totals.workedDays} />
          <Total label="Dias pendentes" value={sheet.totals.pendingDays} />
          <Total label="Sem marcação" value={sheet.totals.absentDays} />
        </dl>
        <p className="text-xs text-neutral-500 print:text-[8px]">
          Marcações registradas: as feitas no aplicativo (REP-P), com o NSR. Marcações tratadas:
          entradas e saídas em pares; * = horário incluído (informado pela pessoa e aprovado, ou
          incluído pelo RH). As desconsideradas e as incluídas aparecem no dia com o motivo. A
          jornada soma os pares completos de entrada e saída, em horas de relógio.
        </p>
      </footer>
    </article>
  );
}

function Eyebrow({ children }: { children: ReactNode }) {
  return <p className="text-xs font-semibold text-neutral-500">{children}</p>;
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <span>
      <span className="font-semibold">{label}:</span> {children}
    </span>
  );
}

function Missing() {
  return <span className="text-amber-700">não informado</span>;
}

function Total({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex gap-1.5">
      <dt>{label}:</dt>
      <dd className="tabular-nums">{value}</dd>
    </div>
  );
}
