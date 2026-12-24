import { engineeringDeciders, notify } from "../notifications/notify";
import type { PaginationOptions } from "convex/server";
import { paginationResultValidator } from "convex/server";
import { v, type Infer } from "convex/values";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { engineeringTables } from "../../schema/engineering";
import { linkSlot, patchEquipmentDetails, setEquipmentStatus } from "./equipmentSlots";
import { notFound, ruleViolation } from "../../lib/domainErrors";

// Equipamento cadastrado em campo (`convex/equipment.ts`) e seus registros de
// instalação/manutenção (`convex/maintenanceLogs.ts`).

// ---------------------------------------------------------------------------
// Validadores de retorno
// ---------------------------------------------------------------------------

export const equipmentDocValidator = v.object({
  _id: v.id("equipment"),
  _creationTime: v.number(),
  ...engineeringTables.equipment.validator.fields,
});

export const equipmentCountsValidator = v.object({
  total: v.number(),
  installing: v.number(),
  operational: v.number(),
  warning: v.number(),
  error: v.number(),
});

const maintenanceLogFields = {
  _id: v.id("maintenanceLogs"),
  _creationTime: v.number(),
  ...engineeringTables.maintenanceLogs.validator.fields,
};

export const assignableEquipmentValidator = v.object({
  _id: v.id("equipment"),
  description: v.optional(v.string()),
  status: engineeringTables.equipment.validator.fields.status,
  token: v.union(v.string(), v.null()),
});

export const equipmentLogValidator = v.object({
  ...maintenanceLogFields,
  photoUrls: v.array(v.string()),
});

export const myMaintenanceLogsValidator = paginationResultValidator(
  v.object({
    ...maintenanceLogFields,
    equipment: v.union(v.object({ description: v.optional(v.string()) }), v.null()),
    qrToken: v.union(v.string(), v.null()),
    photoUrls: v.array(v.string()),
  })
);

// ---------------------------------------------------------------------------
// Equipamentos
// ---------------------------------------------------------------------------

export type UpdateEquipmentInput = {
  id: Id<"equipment">;
  description?: string;
  status?: Doc<"equipment">["status"];
  projectEquipmentId?: Id<"projectEquipment">;
};

/** Atualiza só os campos informados; status e vínculo mudam também a vaga da obra. */
export async function updateEquipment(
  ctx: MutationCtx,
  user: Doc<"users">,
  input: UpdateEquipmentInput
): Promise<Id<"equipment">> {
  const { id, description, status, projectEquipmentId } = input;
  if (!(await ctx.db.get("equipment", id))) throw notFound("Equipment not found");

  if (description !== undefined) await patchEquipmentDetails(ctx, id, { description });
  if (projectEquipmentId !== undefined) {
    const slot = await ctx.db.get("projectEquipment", projectEquipmentId);
    if (slot?.linkedEquipmentId && slot.linkedEquipmentId !== id) {
      throw ruleViolation("Esta vaga já tem um equipamento vinculado");
    }
    await linkSlot(ctx, user, projectEquipmentId, id, { status });
  } else if (status !== undefined) {
    await setEquipmentStatus(ctx, user, id, status);
  }
  return id;
}

export async function countEquipment(ctx: QueryCtx): Promise<Infer<typeof equipmentCountsValidator>> {
  const counts = { total: 0, installing: 0, operational: 0, warning: 0, error: 0 };
  for await (const equipment of ctx.db.query("equipment")) {
    counts.total += 1;
    counts[equipment.status] += 1;
  }
  return counts;
}

/** Equipamentos que ainda não foram alocados a nenhum item de obra. */
export async function listAssignableEquipment(ctx: QueryCtx) {
  const equipment = await ctx.db
    .query("equipment")
    .withIndex("by_projectEquipment", (q) => q.eq("projectEquipmentId", undefined))
    .order("desc")
    .collect();

  return await Promise.all(
    equipment.map(async (e) => {
      const qrCode = await ctx.db
        .query("qrCodes")
        .withIndex("by_equipment", (q) => q.eq("equipmentId", e._id))
        .order("desc")
        .first();
      return {
        _id: e._id,
        description: e.description,
        status: e.status,
        token: qrCode?.token ?? null,
      };
    })
  );
}

// ---------------------------------------------------------------------------
// Registros de instalação/manutenção
// ---------------------------------------------------------------------------

/** Registros de um equipamento, do mais novo ao mais antigo, com as URLs das fotos. */
export async function listEquipmentLogs(ctx: QueryCtx, equipmentId: Id<"equipment">) {
  const logs = await ctx.db
    .query("maintenanceLogs")
    .withIndex("by_equipment", (q) => q.eq("equipmentId", equipmentId))
    .order("desc")
    .collect();

  return await Promise.all(
    logs.map(async (log) => {
      const photoUrls = await Promise.all(log.photoIds.map((id) => ctx.storage.getUrl(id)));
      return {
        ...log,
        photoUrls: photoUrls.filter((url): url is string => url !== null),
      };
    })
  );
}

/** Registros criados pelo usuário, paginados, com o equipamento e o QR de cada um. */
export async function listMyMaintenanceLogs(
  ctx: QueryCtx,
  user: Doc<"users">,
  paginationOpts: PaginationOptions
) {
  const results = await ctx.db
    .query("maintenanceLogs")
    .withIndex("by_createdByUser", (q) => q.eq("createdByUserId", user._id))
    .order("desc")
    .paginate(paginationOpts);

  const page = await Promise.all(
    results.page.map(async (log) => {
      const equipment = await ctx.db.get("equipment", log.equipmentId);
      const qrCode = await ctx.db
        .query("qrCodes")
        .withIndex("by_equipment", (q) => q.eq("equipmentId", log.equipmentId))
        .order("desc")
        .first();
      const photoUrls = await Promise.all(log.photoIds.map((id) => ctx.storage.getUrl(id)));
      return {
        ...log,
        equipment: equipment ? { description: equipment.description } : null,
        qrToken: qrCode?.token ?? null,
        photoUrls: photoUrls.filter((url): url is string => url !== null),
      };
    })
  );

  return { ...results, page };
}

export type CreateMaintenanceLogInput = {
  equipmentId: Id<"equipment">;
  type: "installation" | "maintenance";
  notes?: string;
  tags?: string[];
  status: Doc<"maintenanceLogs">["status"];
  tests?: Doc<"maintenanceLogs">["tests"];
  photoIds: Id<"_storage">[];
};

/** Grava o registro em nome do usuário e leva o status ao equipamento e à vaga da obra. */
export async function createMaintenanceLog(
  ctx: MutationCtx,
  user: Doc<"users">,
  input: CreateMaintenanceLogInput
): Promise<Id<"maintenanceLogs">> {
  if (input.photoIds.length === 0) {
    throw ruleViolation("É obrigatório anexar pelo menos uma foto");
  }

  // Responsável vinculado ao usuário logado (não aceita texto livre).
  const technicianName = user.name;

  await setEquipmentStatus(ctx, user, input.equipmentId, input.status);

  const logId = await ctx.db.insert("maintenanceLogs", {
    equipmentId: input.equipmentId,
    type: input.type,
    technicianName,
    createdByUserId: user._id,
    notes: input.notes?.trim() || undefined,
    tags: input.tags,
    status: input.status,
    tests: input.tests,
    photoIds: input.photoIds,
    createdAt: Date.now(),
  });

  // N9 (erro, com push) e N9b (atenção, só no sino) para quem decide pela
  // engenharia na obra. Equipamento sem obra não gera aviso.
  if (input.status === "error" || input.status === "warning") {
    const equipment = await ctx.db.get("equipment", input.equipmentId);
    const info = equipment ? await equipmentNotificationContext(ctx, equipment) : null;
    const project = info?.projectId ? await ctx.db.get("projects", info.projectId) : null;
    if (info && project) {
      const isError = input.status === "error";
      const params: Record<string, string> = {
        projectId: project._id,
        equipmentId: input.equipmentId,
      };
      if (info.token) params.token = info.token;
      await notify(
        ctx,
        await engineeringDeciders(ctx, project),
        {
          kind: isError ? "N9" : "N9b",
          category: "equipamentos",
          title: `${isError ? "Equipamento com erro" : "Equipamento em atenção"} · ${project.name}`,
          body: isError ? `${info.label}. Registrado por ${technicianName}.` : `${info.label}.`,
          target: "equipamento",
          params,
          projectId: project._id,
          push: isError,
        },
        { actorId: user._id }
      );
    }
  }

  return logId;
}

/**
 * Obra e rótulo do equipamento para o aviso N9: a obra vem do item planejado
 * que ele ocupa, senão da etiqueta (QR), senão do campo legado.
 */
async function equipmentNotificationContext(
  ctx: QueryCtx,
  equipment: Doc<"equipment">
): Promise<{ projectId: Id<"projects"> | undefined; label: string; token: string | undefined }> {
  let planned = equipment.projectEquipmentId
    ? await ctx.db.get("projectEquipment", equipment.projectEquipmentId)
    : null;
  if (!planned) {
    planned = await ctx.db
      .query("projectEquipment")
      .withIndex("by_linkedEquipment", (q) => q.eq("linkedEquipmentId", equipment._id))
      .first();
  }
  const qr = await ctx.db
    .query("qrCodes")
    .withIndex("by_equipment", (q) => q.eq("equipmentId", equipment._id))
    .first();
  const projectId = planned?.projectId ?? qr?.projectId ?? equipment.projectId;
  let label = equipment.description?.trim() || "Equipamento";
  if (planned) {
    const kind = planned.kind === "condensadora" ? "Condensadora" : "Evaporadora";
    label = [`${kind} ${planned.capacidade}`.trim(), planned.ambiente].filter(Boolean).join(", ");
  }
  return { projectId, label, token: qr?.token };
}
