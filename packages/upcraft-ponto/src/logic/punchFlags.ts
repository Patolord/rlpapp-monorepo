/**
 * Alertas da marcação de ponto: o que fugiu da regra quando a marcação foi
 * feita. O servidor nunca recusa uma marcação por estes motivos (recusar
 * empurra o horário para o "horário informado", que é prova fraca); ele
 * registra a marcação com o horário real e marca o alerta para o RH ver.
 */

export const PUNCH_FLAGS = [
  "no_location",
  "no_photo",
  "photo_stale",
  "device_clock",
  "offline_late",
  "repeated",
] as const;

export type PunchFlag = (typeof PUNCH_FLAGS)[number];

/** Rótulo curto (selo no painel e no app). */
export const PUNCH_FLAG_LABELS: Record<PunchFlag, string> = {
  no_location: "Sem localização",
  no_photo: "Sem foto",
  photo_stale: "Foto antiga",
  device_clock: "Relógio do aparelho divergente",
  offline_late: "Enviada com muito atraso",
  repeated: "Toque repetido",
};

/** Explicação (dica no painel e aviso no comprovante). */
export const PUNCH_FLAG_DESCRIPTIONS: Record<PunchFlag, string> = {
  no_location: "A localização é exigida, mas não veio com a marcação.",
  no_photo: "A foto é exigida, mas não veio com a marcação (ou não era uma imagem válida).",
  photo_stale: "A foto foi tirada mais de 5 minutos antes da marcação.",
  device_clock:
    "O relógio do aparelho estava diferente do servidor. Vale o horário do servidor; sem internet, vale o do aparelho e o RH vê a hora real estimada.",
  offline_late: "Marcação sem internet enviada mais de 7 dias depois. O horário é o do aparelho.",
  repeated: "Outra marcação da mesma pessoa poucos minutos antes.",
};

/** Ordem estável e sem repetição (o hash da marcação inclui os alertas). */
export function normalizePunchFlags(flags: Iterable<PunchFlag>): PunchFlag[] {
  const set = new Set(flags);
  return PUNCH_FLAGS.filter((flag) => set.has(flag));
}
