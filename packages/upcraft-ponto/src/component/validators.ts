import { v } from "convex/values";

// Validadores do domínio do ponto (tabelas do componente e argumentos da API).

// As quatro marcações da jornada. O papel de cada marcação não é gravado: é a
// leitura do dia (`logic/pontoDay.ts`), feita a partir da jornada, do
// que a pessoa respondeu no app e do tratamento do RH.
export const timeClockPunchKind = v.union(
  v.literal("entrada"),
  v.literal("almoco_saida"),
  v.literal("almoco_retorno"),
  v.literal("saida")
);

// Papel que a pessoa (no app) ou o RH podem dar a uma marcação.
export const timeClockDeclarableRole = v.union(
  v.literal("entrada"),
  v.literal("almoco_saida"),
  v.literal("almoco_retorno"),
  v.literal("saida"),
  v.literal("entrada_extra"),
  v.literal("saida_extra")
);

// Papel final na leitura do dia (inclui toque repetido e desconsiderada).
export const timeClockPunchRole = v.union(
  v.literal("entrada"),
  v.literal("almoco_saida"),
  v.literal("almoco_retorno"),
  v.literal("saida"),
  v.literal("entrada_extra"),
  v.literal("saida_extra"),
  v.literal("repetida"),
  v.literal("desconsiderada")
);

// Como o papel foi decidido (`RoleBasis` em `logic/pontoDay.ts`).
export const timeClockRoleBasis = v.union(
  v.literal("auto"),
  v.literal("employee"),
  v.literal("rh"),
  v.literal("pending"),
  v.literal("approved")
);

// Jornada de um dia em minutos desde 00:00 (Brasília), como a leitura do dia a
// usa: entrada, saída, duração do almoço (0 = sem intervalo) e a faixa em que
// ele acontece. Também é a forma da jornada antiga (`clockScheduleChanges.schedule`),
// uma só para todos os dias.
export const timeClockWorkSchedule = v.object({
  startMinute: v.number(),
  endMinute: v.number(),
  lunchMinutes: v.number(),
  lunchWindowStartMinute: v.number(),
  lunchWindowEndMinute: v.number(),
});

// Um dia de um horário (`logic/workSchedules.ts`): um período (sem
// intervalo) ou dois (Entrada 1 / Saída 1, Entrada 2 / Saída 2).
export const timeClockScheduleDay = v.object({
  periods: v.array(v.object({ startMinute: v.number(), endMinute: v.number() })),
  // Almoço livre: o horário do almoço varia, só a duração conta.
  freeLunch: v.boolean(),
});

// A semana de um horário: 7 posições como `Date#getDay()` (0 = domingo);
// `null` = folga.
export const timeClockWeekSchedule = v.array(v.union(timeClockScheduleDay, v.null()));

export const timeClockWorkScheduleKind = v.literal("weekly");

export const timeClockRequestStatus = v.union(
  v.literal("pending"),
  v.literal("approved"),
  v.literal("rejected"),
  v.literal("canceled")
);

// Alertas da marcação (ver logic/punchFlags.ts): o que fugiu da regra.
// A marcação é registrada mesmo assim, com o horário real.
export const timeClockPunchFlag = v.union(
  v.literal("no_location"),
  v.literal("no_photo"),
  v.literal("photo_stale"),
  v.literal("device_clock"),
  v.literal("offline_late"),
  v.literal("repeated")
);

// Resultado da checagem da posição contra as cercas das obras.
export const timeClockGeofenceStatus = v.union(
  v.literal("not_controlled"),
  v.literal("inside"),
  v.literal("outside")
);

// O que o app manda junto com a marcação sem internet (`OfflineClockEvidence`):
// execução do app e relógio monotônico na captura e no envio, a hora do
// aparelho no envio e a última diferença medida para o servidor.
export const timeClockOfflineClockEvidence = v.object({
  runtimeId: v.string(),
  capturedElapsedMs: v.number(),
  sentAt: v.number(),
  sentElapsedMs: v.number(),
  sentRuntimeId: v.string(),
  sample: v.optional(
    v.object({
      offsetMs: v.number(),
      uncertaintyMs: v.number(),
      serverAt: v.number(),
      elapsedMs: v.number(),
      runtimeId: v.string(),
    })
  ),
});

export const timeClockOfflineClockStatus = v.union(
  v.literal("ok"),
  v.literal("skewed"),
  v.literal("changed"),
  v.literal("unverified")
);

export const timeClockOfflineClockReason = v.union(
  v.literal("no_evidence"),
  v.literal("no_reference"),
  v.literal("clock_changed"),
  v.literal("ambiguous"),
  v.literal("out_of_bounds")
);

// Resultado da conferência (`OfflineClockCheck`), gravado na criação da
// marcação, ao lado dela: nunca muda a hora da marcação.
export const timeClockOfflineClockCheck = v.object({
  status: timeClockOfflineClockStatus,
  reason: v.optional(timeClockOfflineClockReason),
  estimatedAt: v.optional(v.number()),
  deviceSkewMs: v.optional(v.number()),
  uncertaintyMs: v.optional(v.number()),
  earliestAt: v.optional(v.number()),
  latestAt: v.number(),
});

export const timeClockServerTimeStatus = v.union(
  v.literal("ok"),
  v.literal("over_tolerance"),
  v.literal("failed")
);

export const timeClockServerTimeSource = v.union(
  // Relógio da Divisão Serviço da Hora do Observatório Nacional (a HLB).
  v.literal("on_disho"),
  // Servidores do NTP.br (NIC.br), pelo cabeçalho Date do HTTPS: reserva.
  v.literal("ntp_br")
);

