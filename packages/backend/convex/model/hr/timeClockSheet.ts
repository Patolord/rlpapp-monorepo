/**
 * Ponto: espelho de ponto do mês de uma pessoa (Portaria MTP 671/2021,
 * art. 84). O componente REP-P monta o espelho (`sheet.get`) com a admissão e
 * o cargo que o RH informou no próprio espelho; o que ele não informou vem
 * aqui do cadastro da folha do app com o mesmo CPF do ponto, quando houver um
 * (o usuário do app não tem vínculo com a folha).
 */

import { toBrtDateKey } from "@upcraft/ponto/brt";
import { TIME_SHEET_WORKER_MISSING, timeSheetMissing } from "@upcraft/ponto/timeSheet";
import type { Infer } from "convex/values";
import { timeSheetViewValidator } from "@upcraft/ponto/returns";
import { components } from "../../_generated/api";
import type { Doc } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";

export type TimeSheetView = Infer<typeof timeSheetViewValidator>;

const MAX_PAYROLL_MATCHES = 10;

const WORKER_MESSAGES: ReadonlySet<string> = new Set(Object.values(TIME_SHEET_WORKER_MISSING));

/** Cadastro da folha com o CPF do ponto (o ativo primeiro). */
async function payrollEmployeeByCpf(ctx: QueryCtx, cpf: string): Promise<Doc<"employees"> | null> {
  const rows = await ctx.db
    .query("employees")
    .withIndex("by_cpf_normalized", (q) => q.eq("cpfNormalized", cpf))
    .take(MAX_PAYROLL_MATCHES);
  return rows.find((row) => row.status === "active") ?? rows[0] ?? null;
}

/**
 * O espelho de uma pessoa no mês. `today` (data de hoje em Brasília) separa
 * os dias em andamento e futuros dos que já acabaram.
 */
export async function readTimeSheet(
  ctx: QueryCtx,
  input: { userId: string; year: number; month: number; today: string }
): Promise<TimeSheetView> {
  const view = await ctx.runQuery(components.ponto.sheet.get, input);
  const worker = { ...view.worker };
  if (worker.cpf && (!worker.admissionDate || !worker.jobTitle)) {
    const employee = await payrollEmployeeByCpf(ctx, worker.cpf);
    if (!worker.admissionDate && employee?.hiredAt !== undefined) {
      worker.admissionDate = toBrtDateKey(employee.hiredAt);
      worker.admissionFromPayroll = true;
    }
    if (!worker.jobTitle && employee?.jobTitle?.trim()) {
      worker.jobTitle = employee.jobTitle.trim();
      worker.jobTitleFromPayroll = true;
    }
  }
  const employerBlocking = view.missing.filter((item) => !WORKER_MESSAGES.has(item));
  return { ...view, worker, missing: timeSheetMissing(worker, employerBlocking) };
}
