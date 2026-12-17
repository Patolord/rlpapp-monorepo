/**
 * Ponto (RH): regras da marcação, quem bate ponto (o espelho que o app
 * mantém) e o horário e o CPF de cada pessoa para a lista do painel.
 *
 * As cercas das obras, a liberação da marcação e a localização em serviço são
 * do app (cadastro de obras e permissões dos usuários): ele só informa ao
 * componente o resultado (`syncPerson`, e as obras com cerca na marcação).
 */

import type { WorkSchedule } from "../../logic/pontoDay";
import { missedRequestMaxAgeError } from "../../logic/missedRequests";
import { normalizeWeekdays, reminderTimeError } from "../../logic/timeClockReminders";
import type { Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { logAudit, type Actor, type MutationCtx, type UserId } from "../lib/effects";
import { ruleViolation } from "../lib/errors";
import { getSettings, saveSettings } from "./timeClockDb";
import { assignmentOf, getCurrentUserChanges, latestChange } from "./timeClockScheduleHistory";
import { listPersonCpfs } from "./timeClockRepFiles";
import { assertMayClockIn, syncRepEmployee } from "./timeClockArp";
import { clocksIn, upsertPerson, type PersonInput } from "./timeClockPeople";

/** Horário e CPF de uma pessoa, para a lista "Quem bate ponto" do painel. */
export type ClockPersonInfo = {
  userId: UserId;
  /** Horário da pessoa de hoje em diante (sem ele, vale o padrão da empresa). */
  workScheduleId: Id<"clockWorkSchedules"> | null;
  workScheduleName: string | null;
  /** Jornada própria antiga (de antes dos horários), enquanto ainda vale. */
  legacySchedule: WorkSchedule | null;
  /** CPF (só dígitos) para os arquivos fiscais. */
  cpf: string | null;
};

export type UpdateTimeClockSettingsInput = {
  manDayCostCents?: number;
  photoRequired?: boolean;
  locationRequired?: boolean;
  duplicateWindowMinutes?: number;
  missedRequestMaxAgeDays?: number;
  /** "HH:MM"; `null` desliga o lembrete. */
  entryReminderTime?: string | null;
  exitReminderTime?: string | null;
  reminderWeekdays?: number[];
};

const MAX_PEOPLE_INFO = 2000;

function reminderTime(value: string | null, label: string): string | null {
  if (value === null) return null;
  const error = reminderTimeError(value);
  if (error) throw ruleViolation(`${label}: ${error.toLowerCase()}`);
  return value.trim();
}

// ---------------------------------------------------------------------------
// Quem bate ponto
// ---------------------------------------------------------------------------

/** Horário e CPF de cada pessoa pedida (a lista vem do app). */
export async function listPeopleClockInfo(ctx: QueryCtx, userIds: UserId[]): Promise<ClockPersonInfo[]> {
  if (userIds.length > MAX_PEOPLE_INFO) throw ruleViolation("Pessoas demais");
  const changes = await getCurrentUserChanges(ctx);
  const scheduleNames = new Map(
    (await ctx.db.query("clockWorkSchedules").take(500)).map((doc) => [doc._id, doc.name])
  );
  const cpfs = await listPersonCpfs(ctx);
  const result: ClockPersonInfo[] = [];
  for (const userId of userIds) {
    const assignment = assignmentOf(changes ? changes.get(userId) : await latestChange(ctx, userId));
    const workScheduleId = assignment.kind === "schedule" ? assignment.workScheduleId : null;
    result.push({
      userId,
      workScheduleId,
      workScheduleName: workScheduleId ? (scheduleNames.get(workScheduleId) ?? null) : null,
      legacySchedule: assignment.kind === "legacy" ? assignment.schedule : null,
      cpf: cpfs.get(userId) ?? null,
    });
  }
  return result;
}

/**
 * Depois de uma mudança no cadastro do usuário no app (acessos e ajustes,
 * ativo ou não, nome, exclusão): grava o espelho, exige o CPF de quem passa
 * a bater ponto (a mudança inteira é desfeita sem ele, no app também, porque
 * a chamada é da mesma transação) e leva a ARP ao estado novo (registro "5").
 */
export async function syncPerson(
  ctx: MutationCtx,
  actor: Actor | null,
  input: PersonInput | { userId: UserId; removed: true }
): Promise<void> {
  const before = await upsertPerson(ctx, input);
  if (!("removed" in input)) {
    // Reativar quem já batia ponto não é liberar de novo (fica na lista de
    // quem bate ponto sem CPF, no painel): só a liberação exige o CPF.
    const reactivated = before !== null && !before.removed && !before.active && before.permitted;
    if (clocksIn(input) && !clocksIn(before) && !reactivated) {
      await assertMayClockIn(ctx, { userId: input.userId, name: input.name });
    }
  }
  await syncRepEmployee(ctx, actor, input.userId);
}

/**
 * Atualiza o espelho com o cadastro atual sem tratar como mudança (não
 * exige o CPF): antes de uma operação sobre a pessoa, para o componente
 * conhecer quem o app criou sem passar por `syncPerson`.
 */
export async function refreshPerson(ctx: MutationCtx, actor: Actor | null, input: PersonInput): Promise<void> {
  await upsertPerson(ctx, input);
  await syncRepEmployee(ctx, actor, input.userId);
}

// ---------------------------------------------------------------------------
// Regras
// ---------------------------------------------------------------------------

export async function editTimeClockSettings(
  ctx: MutationCtx,
  actor: Actor,
  input: UpdateTimeClockSettingsInput
): Promise<void> {
  const current = await getSettings(ctx);
  const next = { ...current };
  if (input.manDayCostCents !== undefined) {
    if (!Number.isFinite(input.manDayCostCents) || input.manDayCostCents < 0) {
      throw ruleViolation("Custo do homem-dia inválido");
    }
    next.manDayCostCents = Math.round(input.manDayCostCents);
  }
  if (input.photoRequired !== undefined) next.photoRequired = input.photoRequired;
  if (input.locationRequired !== undefined) next.locationRequired = input.locationRequired;
  if (input.duplicateWindowMinutes !== undefined) {
    if (
      !Number.isFinite(input.duplicateWindowMinutes) ||
      input.duplicateWindowMinutes < 0 ||
      input.duplicateWindowMinutes > 60
    ) {
      throw ruleViolation("Janela de marcação repetida inválida (0 a 60 min)");
    }
    next.duplicateWindowMinutes = input.duplicateWindowMinutes;
  }
  if (input.missedRequestMaxAgeDays !== undefined) {
    const error = missedRequestMaxAgeError(input.missedRequestMaxAgeDays);
    if (error) throw ruleViolation(error);
    next.missedRequestMaxAgeDays = input.missedRequestMaxAgeDays;
  }
  if (input.entryReminderTime !== undefined) {
    next.entryReminderTime = reminderTime(input.entryReminderTime, "Lembrete de entrada");
  }
  if (input.exitReminderTime !== undefined) {
    next.exitReminderTime = reminderTime(input.exitReminderTime, "Lembrete de saída");
  }
  if (input.reminderWeekdays !== undefined) {
    next.reminderWeekdays = normalizeWeekdays(input.reminderWeekdays);
  }
  if (
    next.entryReminderTime !== null &&
    next.exitReminderTime !== null &&
    next.exitReminderTime <= next.entryReminderTime
  ) {
    throw ruleViolation("O lembrete de saída precisa ser depois do de entrada");
  }
  await saveSettings(ctx, next, actor.userId);
  logAudit(ctx, actor, {
    action: "update",
    tableName: "clockSettings",
    recordId: "default",
    entityLabel: "Ponto",
    snapshotBefore: current,
    snapshotAfter: next,
  });
}

/** Regras do ponto (os horários ficam em `timeClockSchedules.ts`). */
export async function getTimeClockSettingsView(ctx: QueryCtx) {
  return await getSettings(ctx);
}
