import {
  BALANCE_STALE_DAYS,
  cashDayLabel,
  cashDayOf,
  cashDaysBetween,
} from "@rlpapp/shared/financeiro/cashflow";
import type { MutationCtx } from "../../_generated/server";
import { activeUsersWithPermission, notify } from "../notifications/notify";
import { getCashAlert } from "./forecast";
import { latestBalance } from "./settings";

/**
 * Conferência semanal do caixa (N28): toda segunda de manhã, quem vê o caixa é
 * avisado da primeira semana apertada ou de que o saldo ficou velho. O texto
 * não leva valor: ele aparece na tela bloqueada do celular.
 */

/** Saldo parado há mais tempo que isto: a tela não está em uso, e o aviso para. */
const BALANCE_ABANDONED_DAYS = 35;

export async function notifyCashWeeklyCheck(ctx: MutationCtx, now: number): Promise<number> {
  const balance = await latestBalance(ctx);
  if (!balance) return 0;
  const today = cashDayOf(now);
  const age = cashDaysBetween(balance.day, today);
  if (age > BALANCE_ABANDONED_DAYS) return 0;

  const week = await getCashAlert(ctx, today);
  const parts: string[] = [];
  if (week) {
    parts.push(
      week.status === "short"
        ? `O caixa fica abaixo do mínimo em ${cashDayLabel(week.lowDay)}.`
        : `A semana de ${cashDayLabel(week.start)} só fecha se as medições previstas entrarem.`
    );
  }
  if (age > BALANCE_STALE_DAYS) parts.push(`O saldo foi informado há ${age} dias: atualize.`);
  if (parts.length === 0) return 0;

  return await notify(ctx, await activeUsersWithPermission(ctx, "caixa.read"), {
    kind: "N28",
    category: "financeiro",
    title: week ? "Semana apertada no caixa" : "Atualize o saldo do caixa",
    body: parts.join(" "),
    target: "caixa",
  });
}
