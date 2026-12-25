import { v, type Infer } from "convex/values";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { logAudit } from "../../lib/audit";
import { ruleViolation } from "../../lib/domainErrors";
import { serviceOrderType } from "../../schema/serviceOrders";
import { requireExternalRef, type ExternalRef } from "../kernel/externalRef";
import { normalizeText } from "../kernel/text";
import { isValidTimestamp } from "../kernel/timestamp";
import { clipLine } from "./input";
import { nextOrderNumber } from "./orders";
import { rememberVisit, resolveSite } from "./sites";

// Histórico do Auvo: cada tarefa concluída lá vira uma OS concluída aqui. A
// planilha é lida no navegador; aqui chegam as visitas já separadas por campo.
// Importar de novo corrige as que já vieram, sem duplicar e sem avisar ninguém.

const SOURCE = "AUVO";
const MAX_VISITS_PER_CALL = 50;
// Cada número e cada nome é uma busca, e o Convex aceita 4096 por função.
const MAX_TASKS = 2000;
const MAX_NAMES = 1000;
const MAX_ACTIVE_USERS = 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
/** Pendência mais antiga que isto entra só como histórico, fora da fila do escritório. */
const OPEN_PENDING_DAYS = 90;

export const importedVisitValidator = v.object({
  taskId: v.string(),
  type: serviceOrderType,
  /** Check-in ou, sem ele, a data da tarefa. */
  date: v.number(),
  scheduledFor: v.optional(v.number()),
  checkInAt: v.optional(v.number()),
  checkOutAt: v.optional(v.number()),
  customerId: v.optional(v.id("customers")),
  customerName: v.string(),
  address: v.optional(v.string()),
  technicianId: v.optional(v.id("users")),
  technicianName: v.optional(v.string()),
  description: v.optional(v.string()),
  report: v.optional(v.string()),
  pendingNote: v.optional(v.string()),
});
export type ImportedVisit = Infer<typeof importedVisitValidator>;

const customerMatch = v.union(v.object({ _id: v.id("customers"), name: v.string() }), v.null());
const technicianMatch = v.union(v.object({ _id: v.id("users"), name: v.string() }), v.null());

export const importMatchesValidator = v.object({
  importedTaskIds: v.array(v.string()),
  customers: v.array(v.object({ name: v.string(), match: customerMatch })),
  technicians: v.array(v.object({ name: v.string(), match: technicianMatch })),
});

export const importResultValidator = v.object({
  created: v.number(),
  updated: v.number(),
  withoutCustomer: v.number(),
  withoutSite: v.number(),
  pendingOpen: v.number(),
});

const taskRef = (taskId: string): ExternalRef =>
  requireExternalRef({ externalSource: SOURCE, externalId: taskId });

async function findImported(
  ctx: QueryCtx,
  { externalSource, externalId }: ExternalRef
): Promise<Doc<"serviceOrders"> | null> {
  return await ctx.db
    .query("serviceOrders")
    .withIndex("by_externalSource_and_externalId", (q) =>
      q.eq("externalSource", externalSource).eq("externalId", externalId)
    )
    .first();
}

/** O único cliente com este nome; com dois iguais, quem importa escolhe. */
async function customerNamed(ctx: QueryCtx, name: string): Promise<Infer<typeof customerMatch>> {
  const nameNormalized = normalizeText(name);
  if (!nameNormalized) return null;
  const found = await ctx.db
    .query("customers")
    .withIndex("by_name_normalized", (q) => q.eq("nameNormalized", nameNormalized))
    .take(2);
  return found.length === 1 ? { _id: found[0]._id, name: found[0].name } : null;
}

/** Conferência antes de importar: o que já veio e quem o app reconhece pelo nome. */
export async function importMatches(
  ctx: QueryCtx,
  input: { taskIds: string[]; customerNames: string[]; technicianNames: string[] }
): Promise<Infer<typeof importMatchesValidator>> {
  if (
    input.taskIds.length > MAX_TASKS ||
    input.customerNames.length > MAX_NAMES ||
    input.technicianNames.length > MAX_NAMES
  ) {
    throw ruleViolation("Planilha grande demais: importe um período menor");
  }
  const importedTaskIds: string[] = [];
  for (const taskId of input.taskIds) {
    if (await findImported(ctx, taskRef(taskId))) importedTaskIds.push(taskId);
  }
  const customers = [];
  for (const name of input.customerNames) {
    customers.push({ name, match: await customerNamed(ctx, name) });
  }
  const users = await ctx.db
    .query("users")
    .withIndex("by_active", (q) => q.eq("isActive", true))
    .take(MAX_ACTIVE_USERS);
  const technicians = input.technicianNames.map((name) => {
    const same = users.filter((user) => normalizeText(user.name) === normalizeText(name));
    return { name, match: same.length === 1 ? { _id: same[0]._id, name: same[0].name } : null };
  });
  return { importedTaskIds, customers, technicians };
}

const clipBlock = (value: string | undefined, max: number) =>
  Array.from((value ?? "").trim()).slice(0, max).join("").trimEnd() || undefined;

async function importVisit(
  ctx: MutationCtx,
  user: Doc<"users">,
  visit: ImportedVisit,
  number: number
): Promise<{ orderId: Id<"serviceOrders">; created: boolean }> {
  const ref = taskRef(visit.taskId);
  const now = Date.now();
  const times = [visit.date, visit.checkInAt, visit.checkOutAt];
  const scheduleOk = visit.scheduledFor === undefined || isValidTimestamp(visit.scheduledFor);
  if (!scheduleOk || times.some((at) => at !== undefined && (!isValidTimestamp(at) || at > now))) {
    throw ruleViolation(`Tarefa ${visit.taskId}: a data está errada ou no futuro`);
  }
  const customer = visit.customerId ? await ctx.db.get("customers", visit.customerId) : null;
  const customerName = customer?.name ?? clipLine(visit.customerName, 120);
  if (!customerName) throw ruleViolation(`Tarefa ${visit.taskId}: falta o cliente`);
  const before = await findImported(ctx, ref);
  const technicianId = visit.technicianId ?? before?.technicianId;
  const technician = technicianId ? await ctx.db.get("users", technicianId) : null;
  const address = clipLine(visit.address, 200) || customer?.address;
  const site = customer ? await resolveSite(ctx, user, customer, { address }) : null;
  const pendingNote = clipBlock(visit.pendingNote, 1000);

  const fields = {
    type: visit.type,
    status: "completed" as const,
    address,
    description: clipBlock(visit.description, 2000),
    technicianId: technician?._id,
    importedTechnician: technician ? undefined : clipLine(visit.technicianName, 120) || undefined,
    date: visit.date,
    scheduledFor: visit.scheduledFor,
    checkIn: visit.checkInAt === undefined ? undefined : { at: visit.checkInAt },
    checkOut: visit.checkOutAt === undefined ? undefined : { at: visit.checkOutAt },
    report: clipBlock(visit.report, 8000),
    outcome: pendingNote ? ("pending" as const) : ("done" as const),
    pendingNote,
    updatedAt: now,
  };
  // Como no técnico: sem cliente reconhecido, a planilha não desfaz o vínculo feito aqui.
  const customerFields =
    customer || !before?.customerId
      ? {
          customerId: customer?._id,
          customerName,
          siteId: site?._id,
          siteName: site?.name,
        }
      : {};
  if (site) await rememberVisit(ctx, site._id, visit.date);

  if (before) {
    await ctx.db.patch("serviceOrders", before._id, {
      ...fields,
      ...customerFields,
      // Só a pendência que a planilha tirou sai da fila; a resolvida não volta.
      pendingOpen: before.pendingOpen && pendingNote !== undefined,
    });
    return { orderId: before._id, created: false };
  }
  const orderId = await ctx.db.insert("serviceOrders", {
    ...fields,
    ...ref,
    customerId: customer?._id,
    customerName,
    siteId: site?._id,
    siteName: site?.name,
    number,
    pendingOpen: pendingNote !== undefined && visit.date >= now - OPEN_PENDING_DAYS * DAY_MS,
    createdByUserId: user._id,
    createdAt: now,
  });
  return { orderId, created: true };
}

export async function importVisits(
  ctx: MutationCtx,
  user: Doc<"users">,
  visits: ImportedVisit[]
): Promise<Infer<typeof importResultValidator>> {
  if (visits.length > MAX_VISITS_PER_CALL) {
    throw ruleViolation(`Máximo de ${MAX_VISITS_PER_CALL} visitas por vez`);
  }
  const result = { created: 0, updated: 0, withoutCustomer: 0, withoutSite: 0, pendingOpen: 0 };
  let number = await nextOrderNumber(ctx);
  let firstId: Id<"serviceOrders"> | null = null;
  for (const visit of visits) {
    const { orderId, created } = await importVisit(ctx, user, visit, number);
    firstId ??= orderId;
    if (created) {
      result.created += 1;
      number += 1;
    } else {
      result.updated += 1;
    }
    const order = (await ctx.db.get("serviceOrders", orderId))!;
    if (!order.customerId) result.withoutCustomer += 1;
    else if (!order.siteId) result.withoutSite += 1;
    if (order.pendingOpen) result.pendingOpen += 1;
  }
  if (firstId) {
    await logAudit(ctx, user, {
      action: "service_order.import",
      tableName: "serviceOrders",
      recordId: firstId,
      details: `Histórico do Auvo: ${result.created} criadas, ${result.updated} atualizadas`,
    });
  }
  return result;
}
