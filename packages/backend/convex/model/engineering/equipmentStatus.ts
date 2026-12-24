import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { logEquipmentHistory } from "../../lib/audit";

// O status de um equipamento vive em dois registros quando a vaga da obra
// (projectEquipment) tem um equipamento real (equipment) vinculado. O progresso
// da obra lê um, a ficha do QR lê o outro: toda mudança de status passa por
// aqui, para os dois nunca discordarem.

export type EquipmentStatus = Doc<"projectEquipment">["status"];

type InstallationDates = Pick<
  Doc<"projectEquipment">,
  "installedAt" | "installationDate"
>;

/** Operacional implica instalado: preenche as datas que faltarem. */
export function installationDatesFor(
  status: EquipmentStatus,
  item: InstallationDates = {}
): InstallationDates {
  if (status !== "operational") return {};
  const now = Date.now();
  return {
    installedAt: item.installedAt ?? now,
    installationDate: item.installationDate ?? now,
  };
}

/** Grava o status na vaga e no equipamento real vinculado, sem histórico. */
export async function writeEquipmentStatus(
  ctx: MutationCtx,
  item: Doc<"projectEquipment">,
  status: EquipmentStatus,
  patch: Partial<Doc<"projectEquipment">> = {}
): Promise<void> {
  await ctx.db.patch("projectEquipment", item._id, {
    ...installationDatesFor(status, item),
    ...patch,
    status,
  });
  if (item.linkedEquipmentId) {
    await ctx.db.patch("equipment", item.linkedEquipmentId, { status });
  }
}

/** Muda o status dos dois registros e anota a mudança no histórico da vaga. */
export async function changeEquipmentStatus(
  ctx: MutationCtx,
  user: Doc<"users">,
  item: Doc<"projectEquipment">,
  status: EquipmentStatus
): Promise<void> {
  await writeEquipmentStatus(ctx, item, status);
  if (item.status === status) return;
  await logEquipmentHistory(ctx, user, {
    equipmentId: item._id,
    action: "status_changed",
    previousValue: item.status,
    newValue: status,
  });
}

/** Status informado pelo equipamento real (registro do QR); leva à vaga, se houver. */
export async function changeRegisteredEquipmentStatus(
  ctx: MutationCtx,
  user: Doc<"users">,
  equipmentId: Id<"equipment">,
  status: EquipmentStatus
): Promise<void> {
  await ctx.db.patch("equipment", equipmentId, { status });
  const equipment = await ctx.db.get("equipment", equipmentId);
  const item = equipment?.projectEquipmentId
    ? await ctx.db.get("projectEquipment", equipment.projectEquipmentId)
    : null;
  if (item) await changeEquipmentStatus(ctx, user, item, status);
}
