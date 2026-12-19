/**
 * Ponto: espelho de ponto do mês de uma pessoa (Portaria MTP 671/2021,
 * art. 84). O componente REP-P monta o espelho (`sheet.get`) com a admissão e
 * o cargo que a ficha do funcionário ligada ao usuário grava nele
 * (`employeePonto.ts`); o que ainda faltar vem aqui direto da ficha.
 */

import { toBrtDateKey } from "@upcraft/ponto/brt";
import { TIME_SHEET_WORKER_MISSING, timeSheetMissing } from "@upcraft/ponto/timeSheet";
import type { Infer } from "convex/values";
import { timeSheetViewValidator } from "@upcraft/ponto/returns";
import { components } from "../../_generated/api";
import type { QueryCtx } from "../../_generated/server";
import { linkedEmployee } from "./employeePonto";

export type TimeSheetView = Infer<typeof timeSheetViewValidator>;

const WORKER_MESSAGES: ReadonlySet<string> = new Set(Object.values(TIME_SHEET_WORKER_MISSING));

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
  // A ficha ligada ao usuário já grava admissão e cargo no ponto; a leitura
  // direta cobre o que ainda não foi regravado (ficha ligada na manutenção).
  const userId = ctx.db.normalizeId("users", input.userId);
  if (userId && (!worker.admissionDate || !worker.jobTitle)) {
    const employee = await linkedEmployee(ctx, userId);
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
