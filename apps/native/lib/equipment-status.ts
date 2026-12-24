import {
  EQUIPMENT_STATUS_LABELS,
  type EquipmentStatus,
} from "@rlpapp/shared/engenharia/equipment";

import type { Tone } from "@/lib/theme";

export type { EquipmentStatus };
export { EQUIPMENT_STATUS_LABELS };

export const EQUIPMENT_STATUS_TONE: Record<EquipmentStatus, Tone> = {
  installing: "info",
  operational: "success",
  warning: "warning",
  error: "danger",
};
