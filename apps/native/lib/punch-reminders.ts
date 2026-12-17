/**
 * Lembretes do ponto no próprio aparelho (notificações locais): depois de
 * cada marcação, o app agenda o próximo lembrete pelo que falta no dia
 * (volta do almoço, almoço, saída) e cancela os anteriores. Funcionam sem
 * internet. Não pede permissão: usa a que o app já tem para os avisos.
 */
import {
  brtMinuteOfDay,
  type ClassifiedDay,
  type WorkSchedule,
} from "@rlpapp/shared/rh/pontoDay";
import * as Notifications from "expo-notifications";

import { toBrtDateKey } from "@/lib/brt-date";
import { Platform } from "react-native";

const PREFIX = "ponto-lembrete-";
/** Folga depois do horário previsto antes de lembrar. */
const GRACE_MINUTES = 20;

/** Marca a notificação como lembrete do ponto (abre a tela de marcação). */
export const PUNCH_REMINDER_DATA = { localPunchReminder: "1" } as const;

export function isPunchReminder(data: Record<string, unknown> | undefined | null): boolean {
  return data?.localPunchReminder === "1";
}

type Reminder = { id: string; minute: number; title: string; body: string };

/** Lembretes que fazem sentido agora, pelo dia lido e pela jornada. */
export function remindersFor(day: ClassifiedDay, schedule: WorkSchedule, nowMinute: number): Reminder[] {
  const { slots, status } = day;
  if (status === "absent" || status === "left") return [];
  const reminders: Reminder[] = [];
  if (status === "lunch" && slots.almoco_saida) {
    reminders.push({
      id: "volta",
      minute: slots.almoco_saida.minute + schedule.lunchMinutes + GRACE_MINUTES,
      title: "Voltou do almoço?",
      body: "Toque para registrar a volta.",
    });
  }
  // Dia sem intervalo previsto (ou folga): não há almoço a lembrar.
  if (!slots.almoco_saida && !slots.almoco_retorno && schedule.lunchMinutes > 0) {
    reminders.push({
      id: "almoco",
      minute: schedule.lunchWindowEndMinute,
      title: "Registrou o almoço?",
      body: "Se já almoçou, toque e informe o horário.",
    });
  }
  if (!slots.saida) {
    reminders.push({
      id: "saida",
      minute: schedule.endMinute + GRACE_MINUTES,
      title: "Não esqueça a saída",
      body: "Toque para registrar a saída.",
    });
  }
  return reminders.filter((reminder) => reminder.minute > nowMinute && reminder.minute < 24 * 60);
}

/**
 * Aviso imediato quando a fila offline enviou uma marcação e o horário
 * esquecido que ia junto não conferia (a pessoa informa de novo).
 */
export async function notifyMissedNotSent(count: number): Promise<void> {
  if (Platform.OS !== "ios" && Platform.OS !== "android") return;
  try {
    await Notifications.scheduleNotificationAsync({
      content: {
        title: count === 1 ? "Horário esquecido não enviado" : "Horários esquecidos não enviados",
        body: "A marcação foi registrada. Informe o horário de novo em Minhas marcações.",
        data: { ...PUNCH_REMINDER_DATA },
      },
      trigger: null,
    });
  } catch (error) {
    console.warn("Não foi possível avisar do horário esquecido", error);
  }
}

/** Fila das trocas: uma termina antes da próxima começar (a última vale). */
let syncQueue: Promise<void> = Promise.resolve();

/** Troca os lembretes agendados pelos do dia atual. Falhas são ignoradas. */
export function syncPunchReminders(
  day: ClassifiedDay,
  schedule: WorkSchedule,
  now: number = Date.now()
): Promise<void> {
  syncQueue = syncQueue.then(() => replaceReminders(day, schedule, now));
  return syncQueue;
}

async function replaceReminders(day: ClassifiedDay, schedule: WorkSchedule, now: number): Promise<void> {
  if (Platform.OS !== "ios" && Platform.OS !== "android") return;
  try {
    const scheduled = await Notifications.getAllScheduledNotificationsAsync();
    await Promise.all(
      scheduled
        .filter((item) => item.identifier.startsWith(PREFIX))
        .map((item) => Notifications.cancelScheduledNotificationAsync(item.identifier))
    );
    const permission = await Notifications.getPermissionsAsync();
    if (permission.status !== "granted") return;
    const nowMinute = brtMinuteOfDay(now);
    for (const reminder of remindersFor(day, schedule, nowMinute)) {
      await Notifications.scheduleNotificationAsync({
        // Um id por dia: tocar no lembrete de hoje e no de amanhã abre a tela as duas vezes.
        identifier: `${PREFIX}${reminder.id}-${toBrtDateKey(now)}`,
        content: { title: reminder.title, body: reminder.body, data: { ...PUNCH_REMINDER_DATA } },
        trigger: {
          type: Notifications.SchedulableTriggerInputTypes.DATE,
          date: new Date(now + (reminder.minute - nowMinute) * 60_000),
          channelId: "ponto",
        },
      });
    }
  } catch (error) {
    console.warn("Não foi possível agendar os lembretes do ponto", error);
  }
}
