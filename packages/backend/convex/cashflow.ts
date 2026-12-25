import { v } from "convex/values";
import { internalMutation } from "./_generated/server";
import { caixaMutation, caixaQuery } from "./lib/rbac";
import {
  addCashEntry,
  cashEntryFields,
  cashEntryValidator,
  listCashEntries,
  removeCashEntry,
  updateCashEntry,
} from "./model/cashflow/entries";
import {
  cashAlertValidator,
  cashForecastValidator,
  getCashAlert,
  getCashForecast,
} from "./model/cashflow/forecast";
import {
  getPaymentPlan,
  markOrdersPaidBeforeBalance,
  paymentPlanValidator,
  paymentSourceArg,
  savePaymentPlan,
} from "./model/cashflow/plans";
import { cashSettingsFields, saveCashBalance, saveCashSettings } from "./model/cashflow/settings";
import { notifyCashWeeklyCheck } from "./model/cashflow/weeklyCheck";
import { cashInstallment } from "./schema/cashflow";

// Caixa: saldo, previsão de 90 dias, lançamentos e datas de pagamento. Só a
// diretoria por padrão (`caixa.read` / `caixa.write`). Dias são "YYYY-MM-DD".

/** Previsão de caixa de `today` até 90 dias, por dia e por semana. */
export const forecast = caixaQuery({
  args: { today: v.string() },
  returns: cashForecastValidator,
  handler: (ctx, { today }) => getCashForecast(ctx, today),
});

/** A primeira semana apertada da previsão, ou null. */
export const alert = caixaQuery({
  args: { today: v.string() },
  returns: cashAlertValidator,
  handler: (ctx, { today }) => getCashAlert(ctx, today),
});

/** Informa o saldo de todas as contas no fim de um dia. */
export const saveBalance = caixaMutation({
  args: { day: v.string(), balanceCents: v.number() },
  returns: v.null(),
  handler: async (ctx, args) => {
    await saveCashBalance(ctx, ctx.user, args);
    return null;
  },
});

/** Grava os ajustes da previsão (null = não informado). */
export const saveSettings = caixaMutation({
  args: cashSettingsFields,
  returns: v.null(),
  handler: async (ctx, args) => {
    await saveCashSettings(ctx, ctx.user, args);
    return null;
  },
});

export const listEntries = caixaQuery({
  args: {},
  returns: v.array(cashEntryValidator),
  handler: (ctx) => listCashEntries(ctx),
});

export const addEntry = caixaMutation({
  args: cashEntryFields,
  returns: v.id("cashEntries"),
  handler: (ctx, args) => addCashEntry(ctx, ctx.user, args),
});

export const updateEntry = caixaMutation({
  args: { entryId: v.id("cashEntries"), ...cashEntryFields },
  returns: v.null(),
  handler: async (ctx, args) => {
    await updateCashEntry(ctx, ctx.user, args);
    return null;
  },
});

export const removeEntry = caixaMutation({
  args: { entryId: v.id("cashEntries") },
  returns: v.null(),
  handler: async (ctx, { entryId }) => {
    await removeCashEntry(ctx, ctx.user, entryId);
    return null;
  },
});

/** As parcelas de uma OC ou de um contrato de empreiteiro. */
export const getPlan = caixaQuery({
  args: { source: paymentSourceArg },
  returns: paymentPlanValidator,
  handler: (ctx, { source }) => getPaymentPlan(ctx, source),
});

/** Grava todas as parcelas; lista vazia volta ao vencimento suposto. */
export const savePlan = caixaMutation({
  args: {
    source: paymentSourceArg,
    installments: v.array(cashInstallment),
    /** O `updatedAt` de `getPlan`: recusa se as parcelas mudaram desde então. */
    expectedUpdatedAt: v.union(v.number(), v.null()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    await savePaymentPlan(ctx, ctx.user, args);
    return null;
  },
});

/** Marca OCs sem parcelas como pagas até o dia do último saldo; devolve quantas. */
export const markOrdersPaid = caixaMutation({
  args: { purchaseOrderIds: v.array(v.id("purchaseOrders")) },
  returns: v.number(),
  handler: (ctx, { purchaseOrderIds }) =>
    markOrdersPaidBeforeBalance(ctx, ctx.user, purchaseOrderIds),
});

/** Aviso N28, chamado pelo cron de segunda; devolve quantas pessoas foram avisadas. */
export const weeklyCheck = internalMutation({
  args: {},
  returns: v.number(),
  handler: (ctx) => notifyCashWeeklyCheck(ctx, Date.now()),
});
