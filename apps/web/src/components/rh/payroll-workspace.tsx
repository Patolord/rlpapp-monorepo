import { api } from "@rlpapp/backend/convex/_generated/api";
import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";
import { formatCurrency } from "@rlpapp/shared";
import { MetricCard, MetricStrip } from "@rlpapp/ui/web";
import { useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useMemo, useState } from "react";
import { toast } from "sonner";

import { PayrollAddEmployeeDialog } from "@/components/rh/payroll-add-employee-dialog";
import { usePackedQuery } from "@/hooks/use-packed-query";
import {
  PayrollAlimonyPanel,
  type AlimonyLine,
} from "@/components/rh/payroll-alimony-panel";
import { PayrollGrid, type PayrollLinePatch } from "@/components/rh/payroll-grid";
import { PayrollLoanDialog } from "@/components/rh/payroll-loan-dialog";
import { PayrollRunParameters } from "@/components/rh/payroll-run-parameters";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { getErrorMessage } from "@/lib/errors";
import { formatPayrollRunLabel } from "@rlpapp/shared/rh/payrollLabels";

type Workspace = FunctionReturnType<typeof api.payroll.getWorkspace>;
type Line = Workspace["lines"][number];

function monthKey(year: number, month: number) {
  return `${year}-${String(month).padStart(2, "0")}`;
}

function currentMonth() {
  const now = new Date();
  return { year: now.getFullYear(), month: now.getMonth() + 1 };
}

function runOptions(centerYear: number) {
  return [centerYear - 1, centerYear, centerYear + 1].flatMap((year) =>
    Array.from({ length: 12 }, (_, index) => {
      const paymentMonth = index + 1;
      const referenceMonth = paymentMonth === 1 ? 12 : paymentMonth - 1;
      const referenceYear = paymentMonth === 1 ? year - 1 : year;
      return {
        value: monthKey(year, paymentMonth),
        year,
        paymentMonth,
        label: formatPayrollRunLabel({
          paymentDay: 5,
          paymentMonth,
          year,
          referenceMonth,
          referenceYear,
        }),
      };
    })
  );
}

function exportCsv(lines: Line[], alimonyLines: AlimonyLine[], key: string) {
  const esc = (value: string) => {
    const neutralized = /^[=+\-@]/.test(value) ? `'${value}` : value;
    return `"${neutralized.replace(/"/g, '""')}"`;
  };
  const num = (cents: number) => (cents / 100).toFixed(2).replace(".", ",");
  const head = [
    "Cod",
    "Nome",
    "Cargo",
    "Salario Base",
    "Proventos",
    "Descontos",
    "Cesta Basica",
    "Dias",
    "Passagem Diaria",
    "Vale Alimentacao",
    "Vale Transporte",
    "Complemento",
    "13o Parcela 1",
    "13o Parcela 2",
    "Desc. Emprestimo",
    "Pagamento Total",
    "F. Pag.",
    "Afastado",
    "Pago",
    "Observacoes",
  ];
  const rows = lines.map((line) =>
    [
      esc(line.code ?? ""),
      esc(line.name),
      esc(line.jobTitle ?? ""),
      num(line.baseSalaryCents),
      num(line.earningsCents),
      num(line.deductionsCents),
      num(line.foodBasketCents),
      String(line.transportFoodDays),
      num(line.dailyTransitCents),
      num(line.mealVoucherCents),
      num(line.transitVoucherCents),
      num(line.supplementCents),
      num(line.thirteenthFirstCents),
      num(line.thirteenthSecondCents),
      num(line.totalLoanDeductionCents),
      num(line.totalPaymentCents),
      line.paymentMethod.toUpperCase(),
      esc(line.awayNotes ?? ""),
      line.paid ? "SIM" : "NAO",
      esc(line.notes ?? ""),
    ].join(";")
  );
  // Pensões alimentícias em bloco próprio: pagamento a terceiros, fora da
  // remuneração do funcionário.
  const alimonyBlock =
    alimonyLines.length === 0
      ? []
      : [
          "",
          ["Pensao alimenticia", "Por conta de", "Valor", "F. Pag.", "Chave PIX", "Pago", "Observacoes"].join(";"),
          ...alimonyLines.map((line) =>
            [
              esc(line.beneficiaryName),
              esc(line.employeeName),
              num(line.amountCents),
              line.paymentMethod.toUpperCase(),
              esc(line.pixKey ?? ""),
              line.paid ? "SIM" : "NAO",
              esc(line.notes ?? ""),
            ].join(";")
          ),
        ];
  const blob = new Blob(["\ufeff" + [head.join(";"), ...rows, ...alimonyBlock].join("\r\n")], {
    type: "text/csv;charset=utf-8",
  });
  const anchor = document.createElement("a");
  anchor.href = URL.createObjectURL(blob);
  anchor.download = `folha-pagto-${key}.csv`;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(anchor.href), 5000);
}

export function PayrollWorkspace() {
  const initial = currentMonth();
  const [year, setYear] = useState(initial.year);
  const [paymentMonth, setPaymentMonth] = useState(initial.month);
  const [search, setSearch] = useState("");
  const [creating, setCreating] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [loanLine, setLoanLine] = useState<Line | null>(null);

  const workspace = usePackedQuery(api.payroll.getWorkspace, {
    year,
    paymentMonth,
  });
  const createRun = useMutation(api.payroll.createRun);
  const updateLine = useMutation(api.payroll.updateLine);
  const togglePaid = useMutation(api.payroll.togglePaid);
  const removeLine = useMutation(api.payroll.removeLine);
  const addEmployeeToRun = useMutation(api.payroll.addEmployeeToRun);
  const closeRun = useMutation(api.payroll.closeRun);
  const reopenRun = useMutation(api.payroll.reopenRun);
  const updateAlimonyLine = useMutation(api.alimonies.updateLine);
  const toggleAlimonyPaid = useMutation(api.alimonies.toggleLinePaid);
  const removeAlimonyLine = useMutation(api.alimonies.removeLine);
  const addAlimonyToRun = useMutation(api.alimonies.addToRun);
  const run = workspace?.run ?? null;
  const closed = run?.status === "closed";
  const lines = useMemo(() => workspace?.lines ?? [], [workspace?.lines]);
  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return lines;
    return lines.filter((line) =>
      `${line.name} ${line.jobTitle ?? ""}`.toLowerCase().includes(term)
    );
  }, [lines, search]);

  function commitLine(lineId: Id<"payrollLines">, patch: PayrollLinePatch) {
    void updateLine({ ...patch, lineId }).catch((error) =>
      toast.error(getErrorMessage(error, "Erro ao salvar linha"))
    );
  }

  const options = runOptions(year);

  // Altura fixa (viewport − header − padding do layout): a grade rola dentro
  // do próprio card, com cabeçalho e totais sempre visíveis, em vez de rolar
  // a página inteira.
  return (
    <div className="flex h-[calc(100vh-6rem)] flex-col gap-3.5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-0.5">
          <div className="text-[11px] font-semibold tracking-[0.08em] text-muted-foreground uppercase">
            RLP Engenharia · RH
          </div>
          <h1 className="text-[22px] font-bold tracking-[-0.01em]">
            Folha de Pagamento {year}
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            className="h-9 rounded-md border border-border bg-card px-2.5 text-[13px] font-semibold"
            value={monthKey(year, paymentMonth)}
            onChange={(event) => {
              const [nextYear, nextMonth] = event.target.value
                .split("-")
                .map(Number);
              setYear(nextYear);
              setPaymentMonth(nextMonth);
            }}
          >
            {options.map((option) => (
              <option key={option.value} value={option.value}>
                {option.year} · {option.label}
              </option>
            ))}
          </select>
          <Input
            className="h-9 w-[210px] text-[13px]"
            placeholder="Buscar nome ou cargo…"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
          <Button
            variant="outline"
            size="sm"
            onClick={() =>
              exportCsv(
                filtered,
                workspace?.alimonyLines ?? [],
                monthKey(year, paymentMonth)
              )
            }
            disabled={lines.length === 0}
          >
            Exportar CSV
          </Button>
          {!run && (
            <Button
              size="sm"
              disabled={creating || workspace === undefined}
              onClick={() => {
                setCreating(true);
                void createRun({ year, paymentMonth })
                  .catch((error) =>
                    toast.error(
                      getErrorMessage(error, "Erro ao abrir a competência")
                    )
                  )
                  .finally(() => setCreating(false));
              }}
            >
              Abrir competência
            </Button>
          )}
          <Button
            size="sm"
            disabled={!run || closed}
            onClick={() => setAddOpen(true)}
          >
            + Funcionário
          </Button>
          {run && (
            <Button
              variant="outline"
              size="sm"
              onClick={() =>
                void (closed
                  ? reopenRun({ runId: run._id })
                  : closeRun({ runId: run._id })
                ).catch((error) =>
                  toast.error(getErrorMessage(error, "Erro ao atualizar folha"))
                )
              }
            >
              {closed ? "Reabrir folha" : "Fechar folha"}
            </Button>
          )}
        </div>
      </div>

      <MetricStrip>
        <MetricCard
          title="Total da folha"
          value={formatCurrency(workspace?.kpis.totalPaymentCents ?? 0)}
          description={`${workspace?.kpis.lineCount ?? 0} pessoas na folha`}
        />
        <MetricCard
          title="Total via PIX"
          value={formatCurrency(workspace?.kpis.pixTotalCents ?? 0)}
          description={`${workspace?.kpis.pixCount ?? 0} pagamentos via PIX`}
        />
        <MetricCard
          title="Empréstimos em aberto"
          value={formatCurrency(workspace?.kpis.outstandingLoanCents ?? 0)}
          description={`${workspace?.kpis.activeLoanCount ?? 0} empréstimos ativos · desc. do mês ${formatCurrency(workspace?.kpis.monthLoanDeductionCents ?? 0)}`}
        />
        <MetricCard
          title="Pagamentos confirmados"
          value={`${workspace?.kpis.paidCount ?? 0} / ${workspace?.kpis.lineCount ?? 0}`}
          description={`${formatCurrency(workspace?.kpis.paidTotalCents ?? 0)} já confirmados`}
        />
        <MetricCard
          title="Pensões alimentícias"
          value={formatCurrency(workspace?.alimonyTotals.totalCents ?? 0)}
          description={`${workspace?.alimonyTotals.count ?? 0} beneficiário${(workspace?.alimonyTotals.count ?? 0) === 1 ? "" : "s"} · ${workspace?.alimonyTotals.paidCount ?? 0} pagas · fora do total da folha`}
        />
      </MetricStrip>

      <PayrollRunParameters run={run} closed={closed} />

      <PayrollGrid
        lines={filtered}
        totalCount={lines.length}
        totals={workspace?.totals}
        status={
          workspace === undefined || creating
            ? "loading"
            : !run
              ? "no-run"
              : "ready"
        }
        closed={closed}
        onCommit={commitLine}
        onTogglePaid={(line) =>
          void togglePaid({ lineId: line._id, paid: !line.paid })
        }
        onRemove={(line) => {
          if (!confirm(`Excluir ${line.name || "esta linha"} deste mês?`)) {
            return;
          }
          void removeLine({ lineId: line._id });
        }}
        onOpenLoans={setLoanLine}
      />
      {run &&
        ((workspace?.alimonyLines.length ?? 0) > 0 ||
          (workspace?.availableAlimonies.length ?? 0) > 0) && (
          <PayrollAlimonyPanel
            lines={workspace?.alimonyLines ?? []}
            totals={
              workspace?.alimonyTotals ?? {
                count: 0,
                totalCents: 0,
                paidCount: 0,
                paidTotalCents: 0,
                pixTotalCents: 0,
              }
            }
            available={workspace?.availableAlimonies ?? []}
            closed={closed}
            onCommit={(lineId, patch) =>
              void updateAlimonyLine({ lineId, ...patch }).catch((error) =>
                toast.error(getErrorMessage(error, "Erro ao salvar pensão"))
              )
            }
            onTogglePaid={(line) =>
              void toggleAlimonyPaid({ lineId: line._id, paid: !line.paid }).catch(
                (error) =>
                  toast.error(getErrorMessage(error, "Erro ao confirmar pensão"))
              )
            }
            onRemove={(line) => {
              if (
                !confirm(
                  `Tirar a pensão de ${line.beneficiaryName} deste mês? O cadastro continua para os próximos.`
                )
              ) {
                return;
              }
              void removeAlimonyLine({ lineId: line._id }).catch((error) =>
                toast.error(getErrorMessage(error, "Erro ao remover pensão"))
              );
            }}
            onAdd={(alimonyId) =>
              void addAlimonyToRun({ runId: run._id, alimonyId }).catch((error) =>
                toast.error(getErrorMessage(error, "Erro ao incluir pensão"))
              )
            }
          />
        )}
      <div className="flex flex-wrap gap-3.5 text-[11.5px] text-muted-foreground">
        <span>
          Valores em R$ · ⚙ colunas calculadas: Vale alim. = dias × VA/dia ·
          Vale transp. = dias × passagem/dia · Cesta = parâmetro quando marcada
          · Emprést. = parcelas ativas no mês (clique para gerenciar) · Total =
          proventos − descontos + cesta + V.A. + V.T. + complemento + 13º −
          emprést.
        </span>
        {closed && <span>Folha fechada — reabra para editar.</span>}
      </div>

      {addOpen && run && (
        <PayrollAddEmployeeDialog
          available={workspace?.availableEmployees ?? []}
          onClose={() => setAddOpen(false)}
          onAdd={async (payload) => {
            await addEmployeeToRun({ runId: run._id, ...payload });
            setAddOpen(false);
          }}
        />
      )}

      {loanLine && (
        <PayrollLoanDialog
          employeeId={loanLine.employeeId}
          employeeName={loanLine.name}
          jobTitle={loanLine.jobTitle}
          year={year}
          paymentMonth={paymentMonth}
          lineId={loanLine._id}
          manualLoanDeductionCents={loanLine.manualLoanDeductionCents}
          closed={closed}
          onClose={() => setLoanLine(null)}
        />
      )}
    </div>
  );
}
