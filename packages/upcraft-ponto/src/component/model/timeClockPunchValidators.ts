import { v } from "convex/values";
import {
  timeClockGeofenceStatus,
  timeClockPunchFlag,
  timeClockPunchRole,
  timeClockRequestStatus,
  timeClockRoleBasis,
  timeClockWorkSchedule,
} from "../validators";
import { dayDetailValidator, punchReceiptDataValidator } from "./timeClockValidators";

/** Validadores da tela de marcação (contexto, marcações do dia, recibo). */

export const punchRulesValidator = v.object({
  photoRequired: v.boolean(),
  locationRequired: v.boolean(),
  duplicateWindowMinutes: v.number(),
});

/** Uma obra com cerca do ponto (id da obra no app). */
export const worksiteValidator = v.object({
  projectId: v.string(),
  name: v.string(),
  latitude: v.number(),
  longitude: v.number(),
  radiusMeters: v.number(),
});

/** Uma marcação nas telas. A foto vai como id no armazenamento do app. */
export const punchRowValidator = v.object({
  _id: v.id("clockPunches"),
  date: v.string(),
  punchedAt: v.number(),
  timeLabel: v.string(),
  sequence: v.number(),
  /** Papel na leitura do dia. */
  kind: timeClockPunchRole,
  basis: timeClockRoleBasis,
  geofenceStatus: timeClockGeofenceStatus,
  worksiteName: v.union(v.string(), v.null()),
  latitude: v.union(v.number(), v.null()),
  longitude: v.union(v.number(), v.null()),
  photoStorageId: v.union(v.string(), v.null()),
  offline: v.boolean(),
  nsr: v.number(),
  /** Hash do comprovante (registro "7" do AFD); `null` = ainda em cálculo. */
  hash: v.union(v.string(), v.null()),
  /** Alertas da marcação (sem foto, sem localização...). */
  flags: v.array(timeClockPunchFlag),
  /** Horários esquecidos enviados junto que ficaram de fora. */
  missedNotSent: v.number(),
});

export const punchContextValidator = v.object({
  /** Dia do contexto ("YYYY-MM-DD"), para o app não misturar um cache antigo. */
  date: v.string(),
  allowed: v.boolean(),
  personName: v.string(),
  rules: punchRulesValidator,
  /** Jornada do dia pelo horário da pessoa (o dela ou o padrão da empresa). */
  schedule: timeClockWorkSchedule,
  /** O horário dá folga neste dia (a jornada vem sem almoço previsto). */
  dayOff: v.boolean(),
  /** Nome do horário (`null`: jornada antiga). */
  scheduleName: v.union(v.string(), v.null()),
  /** A semana do horário, de domingo a sábado (`null` = folga). */
  week: v.array(v.union(timeClockWorkSchedule, v.null())),
  worksites: v.array(worksiteValidator),
  punches: v.array(punchRowValidator),
  /** Horários esquecidos já informados hoje (pendentes ou aprovados). */
  requests: v.array(
    v.object({
      _id: v.id("clockPunchRequests"),
      role: timeClockPunchRole,
      minute: v.number(),
      status: timeClockRequestStatus,
    })
  ),
});

export const punchRegisterReceiptValidator = v.object({
  punchId: v.id("clockPunches"),
  personName: v.string(),
  date: v.string(),
  punchedAt: v.number(),
  timeLabel: v.string(),
  sequence: v.number(),
  /** Papel na leitura do dia. */
  kind: timeClockPunchRole,
  geofenceStatus: timeClockGeofenceStatus,
  worksiteName: v.union(v.string(), v.null()),
  nsr: v.number(),
  /** Hash do comprovante (registro "7" do AFD); `null` = ainda em cálculo. */
  hash: v.union(v.string(), v.null()),
  /** Alertas da marcação: ela foi registrada, mas o RH vai conferir. */
  flags: v.array(timeClockPunchFlag),
  /** `true` quando o `clientPunchId` já existia (reenvio da fila offline). */
  duplicate: v.boolean(),
  /** Horários esquecidos enviados junto que não conferiam e ficaram de fora. */
  missedNotSent: v.number(),
  /** Comprovante de Registro de Ponto do Trabalhador (art. 79). */
  comprovante: punchReceiptDataValidator,
});

export const myDaysValidator = v.object({
  schedule: timeClockWorkSchedule,
  /** Até quantos dias atrás dá para informar um horário esquecido. */
  missedRequestMaxAgeDays: v.number(),
  days: v.array(dayDetailValidator),
});

export const receiptForPdfValidator = v.object({
  receipt: punchReceiptDataValidator,
  developer: v.union(v.object({ name: v.string(), document: v.union(v.string(), v.null()) }), v.null()),
});
