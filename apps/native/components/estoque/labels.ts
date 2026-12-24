import { INVENTORY_DOCUMENT_STATUS_LABELS } from "@rlpapp/shared/estoque/movements";
import { INVENTORY_REQUEST_STATUS_LABELS, type InventoryRequestDisplayStatus } from "@rlpapp/shared/estoque/requests";

import type { Tone } from "@/lib/theme";

export type MovementType = "entry" | "transfer" | "consumption" | "return" | "adjustment";

export const MOVEMENT_LABELS: Record<string, string> = {
  entry: "Entrada no estoque",
  transfer: "Envio para obra",
  consumption: "Consumo",
  return: "Retorno de obra / fornecedor",
  adjustment: "Ajuste de saldo",
  reversal: "Estorno",
};

const L = INVENTORY_DOCUMENT_STATUS_LABELS;

export const DOCUMENT_STATUS: Record<string, { label: string; tone: Tone }> = {
  draft: { label: L.draft, tone: "neutral" },
  pending_approval: { label: L.pending_approval, tone: "warning" },
  approved: { label: L.approved, tone: "info" },
  posted: { label: L.posted, tone: "success" },
  rejected: { label: L.rejected, tone: "danger" },
  reversed: { label: L.reversed, tone: "neutral" },
};

const R = INVENTORY_REQUEST_STATUS_LABELS;

export const REQUEST_STATUS: Record<InventoryRequestDisplayStatus, { label: string; tone: Tone }> = {
  pending: { label: R.pending, tone: "warning" },
  approved: { label: R.approved, tone: "info" },
  partially_sent: { label: R.partially_sent, tone: "warning" },
  rejected: { label: R.rejected, tone: "danger" },
  cancelled: { label: R.cancelled, tone: "neutral" },
  fulfilled: { label: R.fulfilled, tone: "success" },
  closed_short: { label: R.closed_short, tone: "neutral" },
};

export const NEEDS_PROJECT: Record<MovementType, boolean> = {
  entry: false,
  transfer: true,
  consumption: true,
  return: true,
  adjustment: false,
};

/** Saúde do saldo com os rótulos do web (decisão 31). */
export type ReplenishmentState = "below_minimum" | "reorder" | "healthy" | "unconfigured";

export const REPLENISHMENT: Record<ReplenishmentState, { label: string; tone: Tone }> = {
  below_minimum: { label: "Crítico", tone: "danger" },
  reorder: { label: "Repor", tone: "warning" },
  healthy: { label: "OK", tone: "success" },
  unconfigured: { label: "Sem política", tone: "neutral" },
};
