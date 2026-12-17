import { defineTable } from "convex/server";
import { v } from "convex/values";

// Relógio do REP-P (Portaria MTP 671/2021, Anexo IX, itens 2 a 5): a
// conferência do relógio do servidor com a Hora Legal Brasileira e a
// conferência do relógio do aparelho nas marcações feitas sem internet. As
// regras ficam em `@rlpapp/shared/rh/clockSync`.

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

export const hrClockTables = {
  // Conferência do relógio do servidor (o relógio do REP-P) com a Hora Legal
  // Brasileira, de hora em hora (cron "ponto: conferir hora legal"). Uma linha
  // por conferência, guardada por 5 anos (o prazo das ações trabalhistas) e
  // apagada depois. Só mede: o relógio do servidor não é ajustado pelo
  // sistema, por isso não há registro "4" no AFD.
  clockServerTimeChecks: defineTable({
    // Hora do servidor no meio da leitura.
    checkedAt: v.number(),
    status: timeClockServerTimeStatus,
    source: v.optional(timeClockServerTimeSource),
    // Servidor menos Hora Legal (positivo: servidor adiantado).
    serverOffsetMs: v.optional(v.number()),
    // Erro máximo da leitura (meia ida e volta + meio segundo de resolução).
    uncertaintyMs: v.optional(v.number()),
    roundTripMs: v.optional(v.number()),
    // Falha (ou o motivo de ter usado a fonte reserva), curto.
    error: v.optional(v.string()),
  }).index("by_checked_at", ["checkedAt"]),
};
