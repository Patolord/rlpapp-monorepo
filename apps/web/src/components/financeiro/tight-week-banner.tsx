import { formatCurrency } from "@rlpapp/shared";
import { cashDayLabel } from "@rlpapp/shared/financeiro/cashflow";
import { CircleAlert, CircleCheck, TriangleAlert } from "lucide-react";

import { cn } from "@/lib/utils";

import { heaviestOutflows, type CashForecast } from "./cash";

const TONES = {
  short: { box: "border-red-200 bg-red-50 text-red-900", Icon: CircleAlert },
  depends: { box: "border-amber-200 bg-amber-50 text-amber-900", Icon: TriangleAlert },
  ok: { box: "border-emerald-200 bg-emerald-50 text-emerald-900", Icon: CircleCheck },
} as const;

/** A resposta da tela em uma frase: há semana apertada, quando, por quê e o que ajuda. */
export function TightWeekBanner({ forecast }: { forecast: CashForecast }) {
  const { weeks, movements, review, settings } = forecast;
  const week =
    weeks.find(({ status }) => status === "short") ??
    weeks.find(({ status }) => status === "depends");
  const { box, Icon } = TONES[week?.status ?? "ok"];
  const minimum = settings.minimumCents ?? 0;

  if (!week) {
    return (
      <div className={cn("flex gap-3 rounded-xl border px-5 py-4 text-sm", box)}>
        <Icon className="mt-0.5 size-5 shrink-0" />
        <p>
          <strong className="font-semibold">Nenhuma semana apertada nos próximos 90 dias.</strong>{" "}
          {minimum > 0
            ? `O caixa fica acima do mínimo de ${formatCurrency(minimum)}, contando só o que já é devido.`
            : "O caixa não fica negativo, contando só o que já é devido."}
        </p>
      </div>
    );
  }

  const lateCents = review
    .filter((item) => item.direction === "in")
    .reduce((sum, item) => sum + item.amountCents, 0);
  const heavy = heaviestOutflows(movements, week);
  const missing = minimum - (week.status === "short" ? week.lowWithExpectedCents : week.lowCents);
  return (
    <div className={cn("flex gap-3 rounded-xl border px-5 py-4 text-sm", box)} role="status">
      <Icon className="mt-0.5 size-5 shrink-0" />
      <div className="space-y-1">
        <p className="text-base font-semibold">
          {week.status === "short"
            ? `Faltam ${formatCurrency(missing)} na semana de ${cashDayLabel(week.start)}`
            : `A semana de ${cashDayLabel(week.start)} só fecha com as medições previstas`}
        </p>
        <p>
          {week.status === "short"
            ? `Mesmo com as medições previstas, o caixa fica abaixo ${minimum > 0 ? `do mínimo de ${formatCurrency(minimum)}` : "de zero"}.`
            : `Sem elas, faltam ${formatCurrency(missing)} em ${cashDayLabel(week.lowDay)}.`}
        </p>
        {heavy.length > 0 ? (
          <p>
            O que mais pesa:{" "}
            {heavy.map((item) => `${item.label} (${formatCurrency(item.amountCents)})`).join(", ")}.
          </p>
        ) : null}
        {lateCents > 0 ? (
          <p>
            Há {formatCurrency(lateCents)} em recebimentos atrasados que não estão nesta conta.
          </p>
        ) : null}
      </div>
    </div>
  );
}
