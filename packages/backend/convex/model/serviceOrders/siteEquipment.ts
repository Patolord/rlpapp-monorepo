import { v, type Infer } from "convex/values";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { logAudit } from "../../lib/audit";
import { notFound, ruleViolation } from "../../lib/domainErrors";
import { clipLine } from "./input";
import { listPlanEquipment, loadPlan, MAX_EQUIPMENT } from "./plans";
import { plansAt } from "./sites";

// As máquinas de um local: as dos planos de PMOC e as que a RLP instalou nas
// obras que o entregaram. A mesma máquina nos dois lados aparece uma vez só.

const MAX_PROJECTS = 20;
const MAX_INSTALLED = 1000;
const MAX_FLOORS = 300;

const KIND_LABELS: Record<Doc<"projectEquipment">["kind"], string> = {
  condensadora: "Condensadora",
  evaporadora: "Evaporadora",
};

export const siteEquipmentValidator = v.object({
  // Identificação no plano de PMOC ("AC-01"); `null` enquanto está fora dele.
  tag: v.union(v.string(), v.null()),
  planId: v.union(v.id("maintenancePlans"), v.null()),
  planEquipmentId: v.union(v.id("maintenancePlanEquipment"), v.null()),
  // Vaga da obra em que foi instalada.
  projectEquipmentId: v.union(v.id("projectEquipment"), v.null()),
  description: v.string(),
  environment: v.union(v.string(), v.null()),
  capacity: v.union(v.string(), v.null()),
  serialNumber: v.union(v.string(), v.null()),
  installedAt: v.union(v.number(), v.null()),
});
export type SiteEquipment = Infer<typeof siteEquipmentValidator>;

export async function projectsAt(
  ctx: QueryCtx,
  siteId: Id<"maintenanceSites">
): Promise<Doc<"projects">[]> {
  return await ctx.db
    .query("projects")
    .withIndex("by_maintenanceSite", (q) => q.eq("maintenanceSiteId", siteId))
    .take(MAX_PROJECTS);
}

const isInstalled = (slot: Doc<"projectEquipment">) =>
  slot.installedAt !== undefined ||
  slot.linkedEquipmentId !== undefined ||
  slot.status === "operational";

/** O que a obra instalou, com o andar junto do ambiente. */
async function installedByProjects(ctx: QueryCtx, siteId: Id<"maintenanceSites">) {
  const found: { slot: Doc<"projectEquipment">; environment: string }[] = [];
  for (const project of await projectsAt(ctx, siteId)) {
    const floors = await ctx.db
      .query("floors")
      .withIndex("by_project", (q) => q.eq("projectId", project._id))
      .take(MAX_FLOORS);
    const floorLabels = new Map(floors.map((floor) => [floor._id, floor.label]));
    const slots = await ctx.db
      .query("projectEquipment")
      .withIndex("by_project", (q) => q.eq("projectId", project._id))
      .take(MAX_INSTALLED);
    for (const slot of slots) {
      if (!isInstalled(slot)) continue;
      const floor = slot.floorId ? floorLabels.get(slot.floorId) : undefined;
      found.push({ slot, environment: [floor, slot.ambiente].filter(Boolean).join(" · ") });
    }
  }
  return found;
}

export async function siteEquipment(
  ctx: QueryCtx,
  siteId: Id<"maintenanceSites">
): Promise<SiteEquipment[]> {
  const installed = await installedByProjects(ctx, siteId);
  const slots = new Map(installed.map(({ slot }) => [slot._id, slot]));
  const rows: SiteEquipment[] = [];
  const inPlan = new Set<Id<"projectEquipment">>();
  for (const plan of await plansAt(ctx, siteId)) {
    for (const item of await listPlanEquipment(ctx, plan._id)) {
      if (!item.active) continue;
      const slot = item.projectEquipmentId ? slots.get(item.projectEquipmentId) : undefined;
      if (item.projectEquipmentId) inPlan.add(item.projectEquipmentId);
      rows.push({
        tag: item.tag,
        planId: plan._id,
        planEquipmentId: item._id,
        projectEquipmentId: item.projectEquipmentId,
        description: item.description,
        environment: item.environment,
        capacity: item.capacity,
        serialNumber: slot?.serialNumber ?? null,
        installedAt: slot?.installedAt ?? null,
      });
    }
  }
  for (const { slot, environment } of installed) {
    if (inPlan.has(slot._id)) continue;
    rows.push({
      tag: null,
      planId: null,
      planEquipmentId: null,
      projectEquipmentId: slot._id,
      description: `${KIND_LABELS[slot.kind]} ${slot.modelo}`.trim(),
      environment: environment || null,
      capacity: slot.capacidade || null,
      serialNumber: slot.serialNumber ?? null,
      installedAt: slot.installedAt ?? null,
    });
  }
  return rows;
}

/** Máquinas que a obra instalou no local do plano e que nenhum plano dele cobre ainda. */
export async function installedOutsidePlans(
  ctx: QueryCtx,
  planId: Id<"maintenancePlans">
): Promise<SiteEquipment[]> {
  const plan = await loadPlan(ctx, planId);
  if (!plan.siteId) return [];
  // A que saiu do plano (inativa) volta por "Editar", com o histórico dela.
  const known = new Set(
    (await listPlanEquipment(ctx, planId)).map((item) => item.projectEquipmentId)
  );
  return (await siteEquipment(ctx, plan.siteId)).filter(
    (item) => item.planId === null && !known.has(item.projectEquipmentId)
  );
}

const AUTO_TAG = /^AC-(\d+)$/;

/** Põe no plano as máquinas escolhidas, com identificação "AC-01", "AC-02"... */
export async function addInstalledToPlan(
  ctx: MutationCtx,
  user: Doc<"users">,
  input: { planId: Id<"maintenancePlans">; projectEquipmentIds: Id<"projectEquipment">[] }
): Promise<number> {
  const plan = await loadPlan(ctx, input.planId);
  if (!plan.active) throw ruleViolation("Este plano foi encerrado");
  const available = await installedOutsidePlans(ctx, plan._id);
  const chosen = [...new Set(input.projectEquipmentIds)].map((id) => {
    const item = available.find((row) => row.projectEquipmentId === id);
    if (!item) throw notFound("Um dos equipamentos não está disponível para este plano");
    return item;
  });
  if (chosen.length === 0) throw ruleViolation("Escolha ao menos um equipamento");
  const existing = await listPlanEquipment(ctx, plan._id);
  if (existing.length + chosen.length > MAX_EQUIPMENT) {
    throw ruleViolation(`Use até ${MAX_EQUIPMENT} equipamentos por plano`);
  }
  let last = Math.max(0, ...existing.map((item) => Number(AUTO_TAG.exec(item.tag)?.[1] ?? 0)));
  for (const item of chosen) {
    last += 1;
    await ctx.db.insert("maintenancePlanEquipment", {
      planId: plan._id,
      projectEquipmentId: item.projectEquipmentId!,
      tag: `AC-${String(last).padStart(2, "0")}`,
      description: clipLine(item.description, 120),
      environment: clipLine(item.environment ?? "", 80) || undefined,
      capacity: clipLine(item.capacity ?? "", 40) || undefined,
      active: true,
      createdAt: Date.now(),
    });
  }
  await logAudit(ctx, user, {
    action: "maintenance_plan.equipment_from_project",
    tableName: "maintenancePlans",
    recordId: plan._id,
    entityLabel: plan.name,
    details: `${chosen.length} equipamentos da obra`,
  });
  return chosen.length;
}
