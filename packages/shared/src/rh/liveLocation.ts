/**
 * Localização em serviço: o app compartilha a posição de quem está
 * trabalhando (entre uma entrada e a saída seguinte) para o mapa da equipe.
 *
 * As regras aqui são as que mantêm o recurso dentro da LGPD e da CLT, e valem
 * igual no servidor, no painel e no app:
 * - só em serviço: almoço, saída no meio do dia e fim do expediente encerram;
 * - só a última posição: nada de trajeto guardado;
 * - prazo curto: sem nova marcação, o compartilhamento se encerra sozinho;
 * - com ciência: a pessoa lê o aviso no app antes de qualquer envio.
 */

import type { DayStatus } from "@upcraft/ponto/pontoDay";

/**
 * Versão do aviso de ciência. Mude quando o texto de `LIVE_LOCATION_NOTICE`
 * mudar de sentido: quem deu ciência de uma versão antiga volta a ler o aviso.
 */
export const LIVE_LOCATION_NOTICE_VERSION = 1;

/** Intervalo entre os envios de posição pelo app. */
export const LIVE_LOCATION_PING_INTERVAL_MS = 5 * 60 * 1000;

/** Deslocamento que antecipa um envio. */
export const LIVE_LOCATION_PING_DISTANCE_METERS = 150;

/**
 * Tempo máximo de compartilhamento depois de uma marcação. Quem esquece de
 * marcar a saída não segue localizado fora do expediente.
 */
export const LIVE_LOCATION_MAX_STRETCH_MS = 6 * 60 * 60 * 1000;

/** Depois disso sem envio, o mapa mostra a posição como antiga. */
export const LIVE_LOCATION_STALE_MS = 15 * 60 * 1000;

const BRT_OFFSET_MS = -3 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Só quem está trabalhando compartilha (almoço e ausências ficam de fora). */
export function sharesLocationWhen(status: DayStatus): boolean {
  return status === "on_site";
}

/** Meia-noite (Brasília) em que começa o dia civil de `ms`. */
export function startOfBrtDay(ms: number): number {
  const local = ms + BRT_OFFSET_MS;
  return local - (local % DAY_MS) - BRT_OFFSET_MS;
}

/** Meia-noite (Brasília) que encerra o dia civil de `ms`. */
export function endOfBrtDay(ms: number): number {
  return startOfBrtDay(ms) + DAY_MS;
}

/**
 * Até quando vale o compartilhamento aberto pela marcação de `punchedAt`: o
 * prazo máximo ou o fim do dia, o que vier antes.
 */
export function liveLocationDeadline(punchedAt: number): number {
  return Math.min(punchedAt + LIVE_LOCATION_MAX_STRETCH_MS, endOfBrtDay(punchedAt));
}

export type LiveLocationAge = "fresh" | "stale";

/** A posição ainda é recente para o mapa tratar como "agora"? */
export function liveLocationAge(capturedAt: number, now: number): LiveLocationAge {
  return now - capturedAt > LIVE_LOCATION_STALE_MS ? "stale" : "fresh";
}

/** "agora", "há 4 min", "há 1 h 10 min". */
export function formatLocationAge(capturedAt: number, now: number): string {
  const minutes = Math.max(0, Math.floor((now - capturedAt) / 60_000));
  if (minutes < 1) return "agora";
  if (minutes < 60) return `há ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest === 0 ? `há ${hours} h` : `há ${hours} h ${rest} min`;
}

/** Por que o app não está compartilhando a posição agora. */
export type LiveLocationOffReason =
  /** O RH não ligou o compartilhamento para esta pessoa. */
  | "not_enabled"
  /** Falta a pessoa ler o aviso e dar ciência. */
  | "notice_pending"
  /** Fora de serviço: sem entrada, em almoço, ausente ou com o dia encerrado. */
  | "not_in_service"
  /** Passou o prazo máximo desde a última marcação. */
  | "limit_reached";

export const LIVE_LOCATION_OFF_LABEL: Record<LiveLocationOffReason, string> = {
  not_enabled: "Sua localização não é compartilhada.",
  notice_pending: "Leia o aviso para começar a compartilhar a localização em serviço.",
  not_in_service: "Fora de serviço: sua localização não é compartilhada.",
  limit_reached:
    "O compartilhamento parou sozinho: passaram 6 horas desde a última marcação.",
};

/**
 * Aviso que a pessoa lê no app antes de o compartilhamento começar. O painel
 * mostra o mesmo texto ao RH. Mudou o sentido: suba a versão.
 */
export const LIVE_LOCATION_NOTICE = {
  title: "Localização em serviço",
  intro:
    "A RLP Engenharia acompanha onde a equipe de campo está durante o expediente, para organizar os atendimentos, dar suporte e cuidar da segurança de quem trabalha em obra.",
  items: [
    {
      title: "Quando",
      text: "Só enquanto você está em serviço: começa quando você marca a entrada (ou a volta do almoço) e para quando você marca a saída para o almoço ou o fim do expediente. Fora do expediente, no almoço e nas folgas o app não lê a sua localização.",
    },
    {
      title: "O que fica guardado",
      text: "Apenas a sua última posição. Ela é apagada quando o serviço termina. O app não guarda o caminho que você fez.",
    },
    {
      title: "Parada automática",
      text: "Se você esquecer de marcar a saída, o compartilhamento para sozinho 6 horas depois da última marcação e nunca passa da meia-noite.",
    },
    {
      title: "Quem vê",
      text: "Só as pessoas da empresa autorizadas a acompanhar a equipe (RH e gestão). Você vê nesta tela, a qualquer momento, se a localização está sendo compartilhada.",
    },
    {
      title: "Como você percebe",
      text: "Enquanto compartilha, o celular mostra um aviso fixo (Android) ou o indicador de localização (iPhone).",
    },
    {
      title: "Seus direitos",
      text: "O tratamento se apoia no legítimo interesse da empresa (LGPD, art. 7º, IX). Você pode pedir acesso aos seus dados ou se opor ao compartilhamento falando com o RH. O ponto continua funcionando normalmente em qualquer caso: a marcação não depende deste recurso.",
    },
  ],
  acknowledge: "Li e estou ciente",
} as const;
