import { v, type Infer } from "convex/values";
import { isCompetence, type PmocFrequency } from "@rlpapp/shared/manutencao/pmoc";
import {
  byNeighborhood,
  LAST_VISIT_DAY,
  nextRoutineDate,
  spreadVisitDays,
} from "@rlpapp/shared/manutencao/routines";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { logAudit } from "../../lib/audit";
import { notFound, ruleViolation } from "../../lib/domainErrors";
import { maintenanceFrequency } from "../../schema/serviceOrders";
import { cleanBlock, cleanLine } from "./input";
import { resolveSite, routinesAt, siteAfterEdit, sitesOfCustomer } from "./sites";
import { requireTechnician, userName, type UserNames } from "./orders";
import {
  cancelVisits,
  dateOf,
  EARLY_VISIT_MS,
  ensureVisits,
  moveVisits,
  startOfDay,
  type Agreement,
} from "./recurringVisits";

// Rotinas de preventiva: de quanto em quanto tempo cada cliente recebe visita.
// As visitas saem de `recurringVisits.ts`, como as do PMOC.

const MAX_ROUTINES = 500;
/** Clientes por vez ao criar em lote: cada um pode gerar duas visitas na hora. */
const MAX_BATCH = 100;
const UPCOMING_LIMIT = 1000;
const UPCOMING_MS = 70 * 24 * 60 * 60 * 1000;

export const routineRowValidator = v.object({
  _id: v.id("maintenanceRoutines"),
  customerId: v.id("customers"),
  customerName: v.string(),
  // Cliente arquivado: a rotina fica parada.
  customerActive: v.boolean(),
  siteId: v.union(v.id("maintenanceSites"), v.null()),
  siteName: v.union(v.string(), v.null()),
  name: v.union(v.string(), v.null()),
  address: v.union(v.string(), v.null()),
  notes: v.union(v.string(), v.null()),
  frequency: maintenanceFrequency,
  visitDay: v.number(),
  technicianId: v.union(v.id("users"), v.null()),
  technicianName: v.union(v.string(), v.null()),
  startCompetence: v.string(),
  endCompetence: v.union(v.string(), v.null()),
  lastVisitAt: v.union(v.number(), v.null()),
  // "2027-01-25". A data já agendada ou, se a OS ainda não existe, a prevista.
  nextVisit: v.union(v.string(), v.null()),
  // OS da próxima visita, quando já existe.
  nextOrderId: v.union(v.id("serviceOrders"), v.null()),
});

/** Rotinas em vigor, por nome do cliente. */
export async function listRoutines(
  ctx: QueryCtx
): Promise<Infer<typeof routineRowValidator>[]> {
  const now = Date.now();
  const routines = await ctx.db
    .query("maintenanceRoutines")
    .withIndex("by_active", (q) => q.eq("active", true))
    .take(MAX_ROUTINES);
  const upcoming = await ctx.db
    .query("serviceOrders")
    .withIndex("by_date", (q) => q.gte("date", startOfDay(now)).lt("date", now + UPCOMING_MS))
    .take(UPCOMING_LIMIT);
  const next = new Map<Id<"maintenanceRoutines">, Doc<"serviceOrders">>();
  for (const order of upcoming) {
    if (!order.routineId || order.status !== "scheduled" || next.has(order.routineId)) continue;
    next.set(order.routineId, order);
  }
  const names: UserNames = new Map();
  const rows: Infer<typeof routineRowValidator>[] = [];
  for (const routine of routines) {
    const customer = await ctx.db.get("customers", routine.customerId);
    const customerActive = customer?.active ?? false;
    const site = routine.siteId ? await ctx.db.get("maintenanceSites", routine.siteId) : null;
    const order = next.get(routine._id);
    // Sem OS agendada, a de hoje e a que já foi adiantada não contam como próxima.
    const unscheduledFrom = Math.max(
      now + 24 * 60 * 60 * 1000,
      (routine.lastVisitAt ?? 0) + EARLY_VISIT_MS
    );
    rows.push({
      _id: routine._id,
      customerId: routine.customerId,
      customerName: customer?.name ?? "Cliente removido",
      customerActive,
      siteId: site?._id ?? null,
      siteName: site?.name ?? null,
      name: routine.name ?? null,
      address: routine.address ?? null,
      notes: routine.notes ?? null,
      frequency: routine.frequency,
      visitDay: routine.visitDay,
      technicianId: routine.technicianId ?? null,
      technicianName: routine.technicianId
        ? await userName(ctx, names, routine.technicianId)
        : null,
      startCompetence: routine.startCompetence,
      endCompetence: routine.endCompetence ?? null,
      lastVisitAt: routine.lastVisitAt ?? null,
      nextVisit: order
        ? dateOf(order.date)
        : customerActive
          ? nextRoutineDate(routine, dateOf(unscheduledFrom))
          : null,
      nextOrderId: order?._id ?? null,
    });
  }
  return rows.sort((a, b) => a.customerName.localeCompare(b.customerName, "pt-BR"));
}

export type RoutineInput = {
  /** Ausente ao editar: continua no mesmo local. */
  siteId?: Id<"maintenanceSites">;
  name?: string;
  address?: string;
  notes?: string;
  frequency: PmocFrequency;
  visitDay: number;
  technicianId?: Id<"users">;
  startCompetence: string;
  endCompetence?: string;
};

type RoutineTermInput = Pick<RoutineInput, "startCompetence" | "endCompetence">;

function requireTerm({ startCompetence, endCompetence }: RoutineTermInput): void {
  if (!isCompetence(startCompetence)) throw ruleViolation("Informe o primeiro mês");
  if (!endCompetence) return;
  if (!isCompetence(endCompetence)) throw ruleViolation("Informe o último mês");
  if (endCompetence < startCompetence) {
    throw ruleViolation("O último mês vem antes do primeiro");
  }
}

async function cleanRoutine(ctx: QueryCtx, input: RoutineInput) {
  requireTerm(input);
  if (!Number.isInteger(input.visitDay) || input.visitDay < 1 || input.visitDay > LAST_VISIT_DAY) {
    throw ruleViolation(`O dia da visita vai de 1 a ${LAST_VISIT_DAY}`);
  }
  if (input.technicianId) await requireTechnician(ctx, input.technicianId);
  return {
    name: cleanLine(input.name, 120, "Unidade ou serviço") || undefined,
    address: cleanLine(input.address, 200, "Endereço") || undefined,
    notes: cleanBlock(input.notes, 1000, "Observações") || undefined,
    frequency: input.frequency,
    visitDay: input.visitDay,
    technicianId: input.technicianId,
    startCompetence: input.startCompetence,
    endCompetence: input.endCompetence || undefined,
  };
}

async function loadRoutine(
  ctx: QueryCtx,
  routineId: Id<"maintenanceRoutines">
): Promise<Doc<"maintenanceRoutines">> {
  const routine = await ctx.db.get("maintenanceRoutines", routineId);
  if (!routine) throw notFound("Rotina de preventiva não encontrada");
  return routine;
}

/** Dias combinados das visitas mensais que o técnico já tem, em rotinas e no PMOC. */
async function busyDays(ctx: QueryCtx, technicianId?: Id<"users">): Promise<number[]> {
  const routines = await ctx.db
    .query("maintenanceRoutines")
    .withIndex("by_active", (q) => q.eq("active", true))
    .take(MAX_ROUTINES);
  const plans = await ctx.db
    .query("maintenancePlans")
    .withIndex("by_active", (q) => q.eq("active", true))
    .take(MAX_ROUTINES);
  return [...routines, ...plans]
    .filter((agreement) => agreement.technicianId === technicianId)
    .map((agreement) => agreement.visitDay);
}

/** Os locais do cliente que ainda não têm preventiva: criar para todos não repete visita. */
async function withoutRoutine(
  ctx: QueryCtx,
  customer: Doc<"customers">,
  sites: Doc<"maintenanceSites">[]
): Promise<Doc<"maintenanceSites">[]> {
  const missing = [];
  for (const site of sites) {
    if ((await routinesAt(ctx, site._id)).length === 0) missing.push(site);
  }
  if (missing.length === 0) {
    throw ruleViolation(`${customer.name} já tem rotina em todos os locais. Escolha um deles para criar outra.`);
  }
  return missing;
}

/**
 * Cria a rotina de um ou de vários clientes. O cliente com vários locais, sem um
 * escolhido, ganha uma rotina em cada local sem rotina. Sem `visitDay`, o app espalha as
 * visitas pelos dias úteis do mês, com os clientes vizinhos em dias próximos.
 */
export async function createRoutines(
  ctx: MutationCtx,
  user: Doc<"users">,
  input: Omit<RoutineInput, "visitDay"> & {
    customerIds: Id<"customers">[];
    visitDay?: number;
  }
): Promise<number> {
  const { customerIds, siteId, visitDay, address, ...fields } = input;
  const ids = [...new Set(customerIds)];
  if (ids.length === 0) throw ruleViolation("Escolha ao menos um cliente");
  if (ids.length > MAX_BATCH) throw ruleViolation(`Escolha até ${MAX_BATCH} clientes por vez`);
  if (siteId && ids.length > 1) throw ruleViolation("O local é de um cliente só");
  requireTerm(fields);
  const stops: { customer: Doc<"customers">; site: Doc<"maintenanceSites"> | null; address?: string }[] =
    [];
  for (const id of ids) {
    const customer = await ctx.db.get("customers", id);
    if (!customer?.active) throw notFound("Cliente não encontrado");
    // O endereço digitado só faz sentido para um cliente.
    const typed = ids.length === 1 ? cleanLine(address, 200, "Endereço") : "";
    const sites = siteId || typed ? [] : await sitesOfCustomer(ctx, id);
    const visited =
      sites.length > 1
        ? await withoutRoutine(ctx, customer, sites)
        : [await resolveSite(ctx, user, customer, { siteId, address: typed })];
    for (const site of visited) {
      stops.push({ customer, site, address: typed || site?.address || customer.address });
    }
  }
  if (stops.length > MAX_BATCH) {
    throw ruleViolation(`São ${stops.length} locais. Escolha menos clientes: até ${MAX_BATCH} rotinas por vez.`);
  }
  stops.sort((a, b) => byNeighborhood(a.address, b.address));
  const days =
    visitDay === undefined
      ? spreadVisitDays(
          fields.startCompetence,
          await busyDays(ctx, fields.technicianId),
          stops.length
        )
      : stops.map(() => visitDay);

  const now = Date.now();
  const created: Agreement[] = [];
  for (const [index, { customer, site, address: stopAddress }] of stops.entries()) {
    const routineId = await ctx.db.insert("maintenanceRoutines", {
      ...(await cleanRoutine(ctx, {
        ...fields,
        visitDay: days[index],
      })),
      address: stopAddress,
      customerId: customer._id,
      siteId: site?._id,
      active: true,
      createdByUserId: user._id,
      createdAt: now,
      updatedAt: now,
    });
    const routine = await loadRoutine(ctx, routineId);
    await logAudit(ctx, user, {
      action: "maintenance_routine.create",
      tableName: "maintenanceRoutines",
      recordId: routineId,
      entityLabel: customer.name,
    });
    created.push({ kind: "routine", doc: routine });
  }
  await ensureVisits(ctx, created, now, user._id);
  return created.length;
}

export async function updateRoutine(
  ctx: MutationCtx,
  user: Doc<"users">,
  routineId: Id<"maintenanceRoutines">,
  input: RoutineInput
): Promise<void> {
  const before = await loadRoutine(ctx, routineId);
  if (!before.active) throw ruleViolation("Esta rotina foi encerrada");
  const site = await siteAfterEdit(ctx, before, input.siteId);
  const fields = await cleanRoutine(ctx, input);
  const now = Date.now();
  await ctx.db.patch("maintenanceRoutines", routineId, {
    ...fields,
    siteId: site?._id,
    address: fields.address ?? site?.address,
    updatedAt: now,
  });
  const after: Agreement = { kind: "routine", doc: await loadRoutine(ctx, routineId) };
  await moveVisits(ctx, before, after, now, user._id);
  await ensureVisits(ctx, [after], now, user._id);
  await logAudit(ctx, user, {
    action: "maintenance_routine.update",
    tableName: "maintenanceRoutines",
    recordId: routineId,
    entityLabel: await customerName(ctx, before.customerId),
  });
}

async function customerName(ctx: QueryCtx, customerId: Id<"customers">): Promise<string> {
  return (await ctx.db.get("customers", customerId))?.name ?? "Cliente removido";
}

/** Encerra a rotina e cancela as visitas que ainda não começaram. */
export async function closeRoutine(
  ctx: MutationCtx,
  user: Doc<"users">,
  routineId: Id<"maintenanceRoutines">
): Promise<void> {
  const routine = await loadRoutine(ctx, routineId);
  if (!routine.active) return;
  const now = Date.now();
  await ctx.db.patch("maintenanceRoutines", routineId, { active: false, updatedAt: now });
  await cancelVisits(
    ctx,
    { kind: "routine", doc: routine },
    "Rotina de preventiva encerrada",
    now,
    user._id
  );
  await logAudit(ctx, user, {
    action: "maintenance_routine.close",
    tableName: "maintenanceRoutines",
    recordId: routineId,
    entityLabel: await customerName(ctx, routine.customerId),
  });
}
