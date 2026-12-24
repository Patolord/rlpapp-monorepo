import { api } from "@rlpapp/backend/convex/_generated/api";
import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";
import { MONTH_LABELS } from "@rlpapp/shared/rh/payrollLabels";
import { createFileRoute, getRouteApi, Link } from "@tanstack/react-router";
import { useAction, useQuery } from "convex/react";
import { AlertTriangle, ArrowLeft, FileDown, Loader2, Pencil, Printer } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { TimeSheetDocument } from "@/components/rh/time-clock/time-sheet-document";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useCan } from "@/hooks/use-can";
import { usePackedQuery } from "@/hooks/use-packed-query";
import { getErrorMessage } from "@/lib/errors";
import { downloadBlob } from "@/lib/project-documents";
import { todayDateKey } from "@/lib/rh/time-clock";

type SheetSearch = { pessoa?: string; ano?: number; mes?: number };

function parseInt(value: unknown, min: number, max: number): number | undefined {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isInteger(parsed) && parsed >= min && parsed <= max ? parsed : undefined;
}

// Pela id, e não por `Route`: importar `Route` prende esta tela ao arquivo de entrada, que muda a cada deploy.
const route = getRouteApi("/rh/ponto/espelho");

export const Route = createFileRoute("/rh/ponto/espelho")({
  validateSearch: (search: Record<string, unknown>): SheetSearch => ({
    pessoa: typeof search.pessoa === "string" && search.pessoa ? search.pessoa : undefined,
    ano: parseInt(search.ano, 2000, 2100),
    mes: parseInt(search.mes, 1, 12),
  }),
  component: TimeSheetPage,
});

// A página cobre o painel (como a impressão da obra): na impressão só o
// espelho aparece, em A4 deitado.
const PRINT_STYLES = `
@media print {
  body * { visibility: hidden !important; }
  .time-sheet-root, .time-sheet-root .time-sheet, .time-sheet-root .time-sheet * { visibility: visible !important; }
  .time-sheet-root { position: absolute; inset: 0; overflow: visible !important; height: auto !important; background: white; }
  .time-sheet-toolbar { display: none !important; }
  @page { size: A4 landscape; margin: 10mm; }
}
`;

/** Espelho de ponto de uma pessoa no mês, para conferir, imprimir e baixar em PDF. */
function TimeSheetPage() {
  const { pessoa, ano, mes } = route.useSearch();
  const navigate = route.useNavigate();
  const today = todayDateKey();
  const year = ano ?? Number(today.slice(0, 4));
  const month = mes ?? Number(today.slice(5, 7));
  const userId = pessoa as Id<"users"> | undefined;

  const people = usePackedQuery(api.timeClock.listClockPeople, {});
  const view = useQuery(
    api.timeClockSheet.getSheet,
    userId ? { userId, year, month, today } : "skip"
  );
  const renderPdf = useAction(api.timeClockSheet.sheetPdf);
  const canWrite = useCan("rh.ponto.write");
  const [issuedAt, setIssuedAt] = useState(() => Date.now());
  const [downloading, setDownloading] = useState(false);

  const currentYear = Number(today.slice(0, 4));
  const years = Array.from({ length: 4 }, (_, index) => currentYear - index);
  const setSearch = (next: SheetSearch) =>
    void navigate({ search: { pessoa, ano: year, mes: month, ...next }, replace: true });

  function print() {
    setIssuedAt(Date.now());
    // Espera a data de emissão nova ser desenhada.
    requestAnimationFrame(() => window.print());
  }

  async function downloadPdf() {
    if (!userId) return;
    setDownloading(true);
    try {
      const { fileName, bytes, warning } = await renderPdf({ userId, year, month });
      downloadBlob(new Blob([bytes], { type: "application/pdf" }), fileName);
      if (warning) toast.warning(warning);
    } catch (error) {
      toast.error(getErrorMessage(error, "Não foi possível gerar o PDF"));
    } finally {
      setDownloading(false);
    }
  }

  return (
    <div className="time-sheet-root fixed inset-0 z-200 overflow-y-auto bg-neutral-100 dark:bg-neutral-900">
      <style>{PRINT_STYLES}</style>
      <div className="time-sheet-toolbar sticky top-0 z-10 flex flex-wrap items-center gap-2 border-b bg-background px-4 py-3">
        <Button
          variant="ghost"
          size="sm"
          render={<Link to="/rh/ponto/mensal" search={{ ano: year, mes: month }} />}
        >
          <ArrowLeft />
          Mensal
        </Button>
        <Select
          value={userId ?? ""}
          onValueChange={(value) => setSearch({ pessoa: value || undefined })}
        >
          <SelectTrigger className="w-[240px]" aria-label="Pessoa">
            <SelectValue placeholder="Escolha a pessoa" />
          </SelectTrigger>
          <SelectContent>
            {(people ?? [])
              .filter((person) => person.clocksIn || person.userId === userId)
              .map((person) => (
                <SelectItem key={person.userId} value={person.userId}>
                  {person.name}
                </SelectItem>
              ))}
          </SelectContent>
        </Select>
        <Select value={String(month)} onValueChange={(value) => setSearch({ mes: Number(value) })}>
          <SelectTrigger className="w-[100px]" aria-label="Mês">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {MONTH_LABELS.map((label, index) => (
              <SelectItem key={label} value={String(index + 1)}>
                {label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={String(year)} onValueChange={(value) => setSearch({ ano: Number(value) })}>
          <SelectTrigger className="w-[100px]" aria-label="Ano">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {years.map((value) => (
              <SelectItem key={value} value={String(value)}>
                {value}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <div className="ml-auto flex gap-2">
          <Button variant="outline" size="sm" disabled={!view} onClick={print}>
            <Printer />
            Imprimir
          </Button>
          <Button size="sm" disabled={!view || downloading} onClick={() => void downloadPdf()}>
            {downloading ? <Loader2 className="animate-spin" /> : <FileDown />}
            {downloading ? "Gerando PDF…" : "Baixar PDF"}
          </Button>
        </div>
      </div>

      <div className="space-y-4 p-4 md:p-6">
        {!userId ? (
          <p className="py-16 text-center text-muted-foreground">
            Escolha a pessoa para ver o espelho de ponto do mês.
          </p>
        ) : view === undefined ? (
          <div className="flex justify-center py-16">
            <Loader2 className="size-8 animate-spin text-muted-foreground" />
          </div>
        ) : (
          <>
            {view.missing.length > 0 ? (
              <div className="time-sheet-toolbar mx-auto flex max-w-[1120px] gap-2 rounded-md border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100">
                <AlertTriangle className="mt-0.5 size-4 shrink-0" />
                <div>
                  <p className="font-medium">O espelho sai incompleto. Falta:</p>
                  <ul className="list-disc pl-5">
                    {view.missing.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                </div>
              </div>
            ) : null}
            <TimeSheetDocument
              view={view}
              issuedAt={issuedAt}
              workerActions={
                canWrite ? (
                  <Button
                    variant="ghost"
                    size="xs"
                    title="CPF, admissão e cargo vêm da ficha do funcionário"
                    render={<Link to="/rh/funcionarios" />}
                  >
                    <Pencil />
                    Editar na ficha
                  </Button>
                ) : null
              }
            />
          </>
        )}
      </div>
    </div>
  );
}
