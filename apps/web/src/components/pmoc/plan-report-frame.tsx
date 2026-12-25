import { competencesBetween } from "@rlpapp/shared/manutencao/pmoc";
import { Printer } from "lucide-react";
import { useState, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { currentCompetence, defaultReportPeriod, type ReportedPlan } from "@/lib/engenharia/pmoc";

const MAX_MONTHS = 12;

/** Escolha do período e impressão do relatório do PMOC, no escritório e na página do cliente. */
export function PlanReportFrame({
  plan,
  back,
  children,
}: {
  plan: Pick<ReportedPlan, "startCompetence" | "endCompetence">;
  back: ReactNode;
  children: (period: { from: string; to: string }) => ReactNode;
}) {
  const [chosen, setChosen] = useState<{ from: string; to: string } | null>(null);
  const { from, to } = chosen ?? defaultReportPeriod(plan, currentCompetence());
  const length = from && to ? competencesBetween(from, to).length : 0;
  const valid = length >= 1 && length <= MAX_MONTHS;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3 print:hidden">
        <div className="flex items-center gap-3">
          {back}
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
        children({ from, to })
      ) : (
        <p className="text-sm text-amber-700">Escolha um período de 1 a {MAX_MONTHS} meses.</p>
      )}
    </div>
  );
}
