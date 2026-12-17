/**
 * Ponto: lembretes por push para quem bate ponto (avisos N18 e N19). O RH
 * define os horários em Configurações; o cron de 5 min (`convex/crons.ts`)
 * chama `sendDueTimeClockReminders`. O componente REP-P diz quem lembrar
 * (`reminders.takeDue`, uma vez por dia cada lembrete) e o app avisa:
 *
 * - N18, entrada: quem bate ponto, trabalha no dia pelo horário (não é folga)
 *   e ainda não marcou nada.
 * - N19, saída: quem marcou alguma coisa e a última marcação não é a saída.
 *
 * Quando a pessoa marca o ponto, os lembretes ainda não lidos saem do sino
 * (`clearTimeClockReminders`), para não ficar um "marque a entrada" velho.
 */

import { toBrtTimeLabel } from "@upcraft/ponto/brt";
import type { PunchRole } from "@upcraft/ponto/pontoDay";
import { components } from "../../_generated/api";
import type { Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { hasPermission } from "../../lib/rbac";
import { notify } from "../notifications/notify";
import { pontoWritable } from "./ponto";

export const REMINDER_KINDS = { entrada: "N18", saida: "N19" } as const;

const LAST_KIND_LABEL: Record<PunchRole, string> = {
  entrada: "a entrada",
  almoco_saida: "a saída para o almoço",
  almoco_retorno: "a volta do almoço",
  saida: "a saída",
  entrada_extra: "uma volta ao trabalho",
  saida_extra: "uma saída",
  repetida: "uma marcação repetida",
  desconsiderada: "uma marcação desconsiderada",
};

/** Dispara os lembretes vencidos. Devolve quantas pessoas cada um avisou. */
export async function sendDueTimeClockReminders(
  ctx: MutationCtx,
  now: number
): Promise<{ entrada: number; saida: number }> {
  const sent = { entrada: 0, saida: 0 };
  // Na manutenção da virada o componente não grava (nem marca o lembrete como enviado).
  if (!(await pontoWritable(ctx))) return sent;
  const due = await ctx.runMutation(components.ponto.reminders.takeDue, { now });
  for (const reminder of due) {
    if (reminder.kind === "entrada") {
      const people: Id<"users">[] = [];
      for (const userId of reminder.userIds) {
        const user = await ctx.db.get("users", userId as Id<"users">);
        if (user?.isActive && hasPermission(user, "ponto.registrar")) people.push(user._id);
      }
      sent.entrada = await notify(ctx, people, {
        kind: REMINDER_KINDS.entrada,
        category: "ponto",
        title: "Marque a entrada",
        body: "Você ainda não marcou a entrada hoje. Toque para abrir o ponto.",
        target: "ponto",
      });
    } else {
      for (const person of reminder.people) {
        const user = await ctx.db.get("users", person.userId as Id<"users">);
        if (!user || !hasPermission(user, "ponto.registrar")) continue;
        const time = toBrtTimeLabel(person.lastPunchAt);
        sent.saida += await notify(ctx, [user._id], {
          kind: REMINDER_KINDS.saida,
          category: "ponto",
          title: "Marque a saída",
          body: `Sua última marcação hoje foi ${LAST_KIND_LABEL[person.lastKind]}, às ${time}. Não esqueça de marcar a saída.`,
          target: "ponto",
        });
      }
    }
  }
  return sent;
}

/** Tira do sino os lembretes do ponto ainda não lidos (a pessoa já marcou). */
export async function clearTimeClockReminders(
  ctx: MutationCtx,
  userId: Id<"users">
): Promise<void> {
  const kinds: string[] = Object.values(REMINDER_KINDS);
  const unread = await ctx.db
    .query("notifications")
    .withIndex("by_user_read", (q) => q.eq("userId", userId).eq("readAt", undefined))
    .take(100);
  const now = Date.now();
  for (const notification of unread) {
    if (kinds.includes(notification.kind)) {
      await ctx.db.patch("notifications", notification._id, { readAt: now });
    }
  }
}
