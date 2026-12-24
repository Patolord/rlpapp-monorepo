import type { WithoutSystemFields } from "convex/server";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { logEquipmentHistory } from "../../lib/audit";
import { notFound, ruleViolation } from "../../lib/domainErrors";

/**
 * A vaga da obra (`projectEquipment`) e o equipamento real que a ocupa
 * (`equipment`) são dois registros do mesmo aparelho. Três coisas ficam nos
 * dois: o vínculo, o status e a obra da etiqueta. Este arquivo é o único que
 * grava as duas tabelas (o ESLint barra as demais), então os lados não têm como
 * discordar: quem chama muda o aparelho, não um dos registros.
 *
 * As datas de instalação saem do status: operacional implica instalado.
 */

export type EquipmentStatus = Doc<"projectEquipment">["status"];

type Slot = Doc<"projectEquipment">;
type SlotFields = WithoutSystemFields<Slot>;
type EquipmentFields = WithoutSystemFields<Doc<"equipment">>;

/** Campos que só mudam pelas funções de vínculo e de status. */
type SharedSlotField = "status" | "linkedEquipmentId" | "installedAt" | "installationDate" | "testDate";

function installationDatesFor(
  status: EquipmentStatus,
  slot: Pick<Slot, "installedAt" | "installationDate"> = {}
): Pick<Slot, "installedAt" | "installationDate"> {
  if (status !== "operational") return {};
  const now = Date.now();
  return {
    installedAt: slot.installedAt ?? now,
    installationDate: slot.installationDate ?? now,
  };
}

/** Vaga nova, ainda sem equipamento; sem status informado, "instalando". */
export async function insertSlot(
  ctx: MutationCtx,
  fields: Omit<SlotFields, SharedSlotField> & { status?: EquipmentStatus }
): Promise<Id<"projectEquipment">> {
  const status = fields.status ?? "installing";
  return await ctx.db.insert("projectEquipment", {
    ...fields,
    status,
    ...installationDatesFor(status),
  });
}

/** Dados da vaga que não dependem do equipamento (modelo, ambiente, prazo...). */
export async function patchSlotDetails(
  ctx: MutationCtx,
  slotId: Id<"projectEquipment">,
  details: Partial<Omit<SlotFields, SharedSlotField>>
): Promise<void> {
  await ctx.db.patch("projectEquipment", slotId, details);
}

/** Equipamento real novo, ainda sem vaga. */
export async function insertEquipment(
  ctx: MutationCtx,
  fields: Omit<EquipmentFields, "projectEquipmentId">
): Promise<Id<"equipment">> {
  return await ctx.db.insert("equipment", fields);
}

export async function patchEquipmentDetails(
  ctx: MutationCtx,
  equipmentId: Id<"equipment">,
  details: Partial<Omit<EquipmentFields, "status" | "projectEquipmentId">>
): Promise<void> {
  await ctx.db.patch("equipment", equipmentId, details);
}

/**
 * Obra da etiqueta (`qrCodes.projectId`, denormalizada): a da vaga que o
 * equipamento ocupa. `undefined` limpa.
 */
async function syncQrProjectId(
  ctx: MutationCtx,
  equipmentId: Id<"equipment">,
  projectId: Id<"projects"> | undefined
): Promise<void> {
  const qrCodes = await ctx.db
    .query("qrCodes")
    .withIndex("by_equipment", (q) => q.eq("equipmentId", equipmentId))
    .collect();
  for (const qr of qrCodes) {
    if (qr.projectId !== projectId) await ctx.db.patch("qrCodes", qr._id, { projectId });
  }
}

/** Uma ação de campo que muda o status: entra no histórico com o próprio nome. */
export type StatusAction = {
  name: string;
  notes?: string;
  location?: { latitude: number; longitude: number };
  /** Datas que a ação registra além das que o status implica. */
  dates?: Partial<Pick<Slot, "installedAt" | "installationDate" | "testDate">>;
};

/** Muda o status do aparelho que está (ou estará) na vaga. */
export async function setSlotStatus(
  ctx: MutationCtx,
  user: Doc<"users">,
  slot: Slot,
  status: EquipmentStatus,
  action?: StatusAction
): Promise<void> {
  await ctx.db.patch("projectEquipment", slot._id, {
    ...installationDatesFor(status, slot),
    ...action?.dates,
    status,
  });
  if (slot.linkedEquipmentId) {
    await ctx.db.patch("equipment", slot.linkedEquipmentId, { status });
  }
  if (!action && slot.status === status) return;
  await logEquipmentHistory(ctx, user, {
    equipmentId: slot._id,
    action: action?.name ?? "status_changed",
    previousValue: slot.status,
    newValue: status,
    notes: action?.notes,
    location: action?.location,
  });
}

/** A vaga que o equipamento ocupa, por qualquer dos dois lados do vínculo. */
async function slotOf(
  ctx: MutationCtx,
  equipment: Doc<"equipment">
): Promise<Slot | null> {
  const slot = await ctx.db
    .query("projectEquipment")
    .withIndex("by_linkedEquipment", (q) => q.eq("linkedEquipmentId", equipment._id))
    .first();
  if (slot || !equipment.projectEquipmentId) return slot;
  // Vínculo antigo gravado só no equipamento: vale se a vaga não tem outro.
  const planned = await ctx.db.get("projectEquipment", equipment.projectEquipmentId);
  return planned && !planned.linkedEquipmentId ? planned : null;
}

/** Muda o status do aparelho a partir do equipamento real (registro do QR). */
export async function setEquipmentStatus(
  ctx: MutationCtx,
  user: Doc<"users">,
  equipmentId: Id<"equipment">,
  status: EquipmentStatus
): Promise<void> {
  const equipment = await ctx.db.get("equipment", equipmentId);
  if (!equipment) throw notFound("Equipamento não encontrado");
  await ctx.db.patch("equipment", equipmentId, { status });
  const slot = await slotOf(ctx, equipment);
  if (slot) await setSlotStatus(ctx, user, slot, status);
}

/** Solta o equipamento real da vaga; ele continua com o status que tinha. */
async function releaseEquipment(ctx: MutationCtx, slot: Slot): Promise<void> {
  if (!slot.linkedEquipmentId) return;
  await ctx.db.patch("equipment", slot.linkedEquipmentId, { projectEquipmentId: undefined });
  await syncQrProjectId(ctx, slot.linkedEquipmentId, undefined);
}

/**
 * Põe o equipamento real na vaga. Os dois passam a ter um status só: o
 * informado, ou o que o equipamento já tinha. Quem ocupava a vaga é solto.
 * `installed` registra a instalação mesmo com o aparelho em alerta ou falha.
 */
export async function linkSlot(
  ctx: MutationCtx,
  user: Doc<"users">,
  slotId: Id<"projectEquipment">,
  equipmentId: Id<"equipment">,
  options: { status?: EquipmentStatus; installed?: boolean } = {}
): Promise<void> {
  const slot = await ctx.db.get("projectEquipment", slotId);
  if (!slot) throw notFound("Equipamento planejado não encontrado");
  const equipment = await ctx.db.get("equipment", equipmentId);
  if (!equipment) throw notFound("Equipamento não encontrado");
  const occupied = await slotOf(ctx, equipment);
  if (occupied && occupied._id !== slotId) {
    throw ruleViolation("Este equipamento já está vinculado a outro item");
  }

  if (slot.linkedEquipmentId !== equipmentId) await releaseEquipment(ctx, slot);
  const dates = options.installed ? installationDatesFor("operational", slot) : {};
  await ctx.db.patch("projectEquipment", slotId, { linkedEquipmentId: equipmentId, ...dates });
  await ctx.db.patch("equipment", equipmentId, { projectEquipmentId: slotId });
  await syncQrProjectId(ctx, equipmentId, slot.projectId);
  await setSlotStatus(
    ctx,
    user,
    { ...slot, ...dates, linkedEquipmentId: equipmentId },
    options.status ?? equipment.status
  );
}

/** Esvazia a vaga, que volta a "instalando" sem as datas do equipamento que saiu. */
export async function unlinkSlot(
  ctx: MutationCtx,
  user: Doc<"users">,
  slot: Slot
): Promise<void> {
  await releaseEquipment(ctx, slot);
  await ctx.db.patch("projectEquipment", slot._id, {
    linkedEquipmentId: undefined,
    installedAt: undefined,
    installationDate: undefined,
    testDate: undefined,
  });
  await setSlotStatus(ctx, user, { ...slot, linkedEquipmentId: undefined }, "installing");
}

/** Apaga a vaga e solta o equipamento real que estava nela. */
export async function deleteSlot(ctx: MutationCtx, slot: Slot): Promise<void> {
  await releaseEquipment(ctx, slot);
  await ctx.db.delete("projectEquipment", slot._id);
}

/** Vaga e equipamento gravados com status diferentes, antes de este arquivo existir. */
export async function slotDisagreesWithEquipment(ctx: QueryCtx, slot: Slot): Promise<boolean> {
  if (!slot.linkedEquipmentId) return false;
  const equipment = await ctx.db.get("equipment", slot.linkedEquipmentId);
  return equipment !== null && equipment.status !== slot.status;
}
