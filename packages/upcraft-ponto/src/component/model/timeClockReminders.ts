/**
 * Ponto: lembretes para quem bate ponto. O RH define os horários em
 * Configurações; o app chama `takeDueReminders` (no cron dele) e envia os
 * avisos (push e sino são do app). Cada lembrete sai uma vez por dia:
 *
 * - entrada: quem bate ponto, trabalha no dia pelo horário (não é folga) e
 *   ainda não marcou nada.
 * - saída: quem marcou alguma coisa e a última marcação não é a saída.
 */

import type { PunchRole } from "../../logic/pontoDay";
import { parseTimeOfDay } from "../../logic/timeClockReminders";
import type { MutationCtx, UserId } from "../lib/effects";
import { BRT_OFFSET_MS, toBrtDateKey } from "./timeClock";
import {
  getReminderSentOn,
  getSettings,
  markReminderSent,
  type ReminderKind,
  type TimeClockSettings,
} from "./timeClockDb";
import { scheduleResolver } from "./timeClockScheduleHistory";
import { clocksIn, getPerson, listClockPeople } from "./timeClockPeople";

/** Passado o horário, o lembrete ainda sai por até 1 h (cron atrasado, deploy). */
export const REMINDER_GRACE_MINUTES = 60;
const MAX_DAYS_PER_DATE = 4000;

/** Última marcação que já fecha o dia (a pessoa saiu). */
const LEFT_ROLES: ReadonlySet<PunchRole> = new Set(["saida", "saida_extra"]);

/** Um lembrete a enviar agora: para quem e, na saída, a última marcação de cada um. */
export type DueReminder =
  | { kind: "entrada"; userIds: UserId[] }
  | { kind: "saida"; people: Array<{ userId: UserId; lastKind: PunchRole; lastPunchAt: number }> };

/** Data, minuto do dia e dia da semana em Brasília. */
export function brtClock(now: number): { date: string; minutes: number; weekday: number } {
  const wall = new Date(now + BRT_OFFSET_MS);
  return {
    date: toBrtDateKey(now),
    minutes: wall.getUTCHours() * 60 + wall.getUTCMinutes(),
    weekday: wall.getUTCDay(),
  };
}

/** Lembretes que devem sair agora (regra pura, sem `ctx`). */
export function dueReminderKinds(
  settings: Pick<TimeClockSettings, "entryReminderTime" | "exitReminderTime" | "reminderWeekdays">,
  sentOn: Record<ReminderKind, string | null>,
  now: number
): ReminderKind[] {
  const clock = brtClock(now);
  if (!settings.reminderWeekdays.includes(clock.weekday)) return [];
  const due: ReminderKind[] = [];
  const times: [ReminderKind, string | null][] = [
    ["entrada", settings.entryReminderTime],
    ["saida", settings.exitReminderTime],
  ];
  for (const [kind, time] of times) {
    if (time === null || sentOn[kind] === clock.date) continue;
    const at = parseTimeOfDay(time);
    if (at === null) continue;
    if (clock.minutes >= at && clock.minutes < at + REMINDER_GRACE_MINUTES) due.push(kind);
  }
  return due;
}

/**
 * Os lembretes vencidos agora, já marcados como enviados hoje (se o app
 * falhar ao avisar, a transação inteira volta atrás).
 */
export async function takeDueReminders(ctx: MutationCtx, now: number): Promise<DueReminder[]> {
  const settings = await getSettings(ctx);
  if (settings.entryReminderTime === null && settings.exitReminderTime === null) return [];
  const due = dueReminderKinds(settings, await getReminderSentOn(ctx), now);
  if (due.length === 0) return [];

  const { date } = brtClock(now);
  const days = await ctx.db
    .query("clockDays")
    .withIndex("by_date", (q) => q.eq("date", date))
    .take(MAX_DAYS_PER_DATE);

  const result: DueReminder[] = [];
  for (const kind of due) {
    await markReminderSent(ctx, kind, date);
    if (kind === "entrada") {
      const present = new Set(days.map((day) => day.userId));
      const resolve = scheduleResolver(ctx).day;
      const missing: UserId[] = [];
      for (const person of await listClockPeople(ctx)) {
        if (present.has(person.userId)) continue;
        // Folga pelo horário da pessoa: não há entrada a lembrar.
        if ((await resolve(person.userId, date)).dayOff) continue;
        missing.push(person.userId);
      }
      result.push({ kind, userIds: missing });
    } else {
      const people = [];
      for (const day of days) {
        if (LEFT_ROLES.has(day.lastKind)) continue;
        if (!clocksIn(await getPerson(ctx, day.userId))) continue;
        people.push({ userId: day.userId, lastKind: day.lastKind, lastPunchAt: day.lastPunchAt });
      }
      result.push({ kind, people });
    }
  }
  return result;
}
