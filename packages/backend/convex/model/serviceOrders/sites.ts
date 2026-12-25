import { v, type Infer } from "convex/values";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { logAudit } from "../../lib/audit";
import { notFound, ruleViolation } from "../../lib/domainErrors";
import { normalizeText } from "../kernel/text";
import { cleanBlock, cleanLine, clipLine } from "./input";
import { wantPlace } from "./places";

// Locais: os prédios, lojas e andares que a manutenção visita. É do local que
// saem as visitas, as preventivas e o PMOC. A obra que o entregou aponta para
// ele (`handover.ts`), mas a maioria dos locais nunca foi obra da RLP.

const MAX_SITES = 1000;
/** Locais de um mesmo cliente (redes de lojas). */
export const MAX_CUSTOMER_SITES = 200;
const MAX_AGREEMENTS = 500;

export const siteOptionValidator = v.object({
  _id: v.id("maintenanceSites"),
  name: v.string(),
  address: v.union(v.string(), v.null()),
});

export const siteRowValidator = v.object({
  ...siteOptionValidator.fields,
  customerId: v.id("customers"),
  customerName: v.string(),
  notes: v.union(v.string(), v.null()),
  active: v.boolean(),
  lastVisitAt: v.union(v.number(), v.null()),
  hasRoutine: v.boolean(),
  hasPlan: v.boolean(),
});
export type SiteRow = Infer<typeof siteRowValidator>;

type Site = Doc<"maintenanceSites">;

export async function loadSite(ctx: QueryCtx, siteId: Id<"maintenanceSites">): Promise<Site> {
  const site = await ctx.db.get("maintenanceSites", siteId);
  if (!site) throw notFound("Local não encontrado");
  return site;
}

/** Locais em uso de um cliente, por nome. */
export async function sitesOfCustomer(
  ctx: QueryCtx,
  customerId: Id<"customers">
): Promise<Site[]> {
  const sites = await ctx.db
    .query("maintenanceSites")
    .withIndex("by_customerId", (q) => q.eq("customerId", customerId))
    .take(MAX_CUSTOMER_SITES);
  return sites
    .filter((site) => site.active)
    .sort((a, b) => a.name.localeCompare(b.name, "pt-BR", { numeric: true }));
}

export const toSiteOption = (site: Site): Infer<typeof siteOptionValidator> => ({
  _id: site._id,
  name: site.name,
  address: site.address ?? null,
});

export const siteLabel = (site: Pick<Site, "name">, customer: { name: string } | null) =>
  [customer?.name, site.name].filter(Boolean).join(" · ");

/** Todos os locais, por cliente e nome. */
export async function listSites(ctx: QueryCtx, archived: boolean): Promise<SiteRow[]> {
  const sites = await ctx.db
    .query("maintenanceSites")
    .withIndex("by_active", (q) => q.eq("active", !archived))
    .take(MAX_SITES);
  const routines = await ctx.db
    .query("maintenanceRoutines")
    .withIndex("by_active", (q) => q.eq("active", true))
    .take(MAX_AGREEMENTS);
  const plans = await ctx.db
    .query("maintenancePlans")
    .withIndex("by_active", (q) => q.eq("active", true))
    .take(MAX_AGREEMENTS);
  const withRoutine = new Set(routines.map((routine) => routine.siteId));
  const withPlan = new Set(plans.map((plan) => plan.siteId));
  const names = new Map<Id<"customers">, string>();
  const rows: SiteRow[] = [];
  for (const site of sites) {
    if (!names.has(site.customerId)) {
      const customer = await ctx.db.get("customers", site.customerId);
      names.set(site.customerId, customer?.name ?? "Cliente removido");
    }
    rows.push(
      toSiteRow(site, names.get(site.customerId)!, {
        hasRoutine: withRoutine.has(site._id),
        hasPlan: withPlan.has(site._id),
      })
    );
  }
  return rows.sort(
    (a, b) =>
      a.customerName.localeCompare(b.customerName, "pt-BR") ||
      a.name.localeCompare(b.name, "pt-BR", { numeric: true })
  );
}

export function toSiteRow(
  site: Site,
  customerName: string,
  coverage: Pick<SiteRow, "hasRoutine" | "hasPlan">
): SiteRow {
  return {
    ...toSiteOption(site),
    customerId: site.customerId,
    customerName,
    notes: site.notes ?? null,
    active: site.active,
    lastVisitAt: site.lastVisitAt ?? null,
    ...coverage,
  };
}

export type SiteInput = { name: string; address?: string; notes?: string };

function cleanSite(input: SiteInput) {
  const name = cleanLine(input.name, 120, "Nome");
  if (!name) throw ruleViolation("Informe o nome do local");
  return {
    name,
    address: cleanLine(input.address, 200, "Endereço") || undefined,
    notes: cleanBlock(input.notes, 1000, "Orientações") || undefined,
  };
}

async function requireFreeName(
  ctx: QueryCtx,
  customerId: Id<"customers">,
  name: string,
  except?: Id<"maintenanceSites">
): Promise<void> {
  const taken = (await sitesOfCustomer(ctx, customerId)).some(
    (site) => site._id !== except && normalizeText(site.name) === normalizeText(name)
  );
  if (taken) throw ruleViolation(`Este cliente já tem um local chamado "${name}"`);
}

export async function createSite(
  ctx: MutationCtx,
  user: Doc<"users">,
  input: SiteInput & { customerId: Id<"customers"> }
): Promise<Id<"maintenanceSites">> {
  const customer = await ctx.db.get("customers", input.customerId);
  if (!customer?.active) throw notFound("Cliente não encontrado");
  const fields = cleanSite(input);
  await requireFreeName(ctx, customer._id, fields.name);
  return (await insertSite(ctx, user, customer, fields))._id;
}

async function insertSite(
  ctx: MutationCtx,
  user: Pick<Doc<"users">, "_id">,
  customer: Doc<"customers">,
  fields: { name: string; address?: string; notes?: string }
): Promise<Site> {
  const now = Date.now();
  const siteId = await ctx.db.insert("maintenanceSites", {
    customerId: customer._id,
    ...fields,
    active: true,
    createdByUserId: user._id,
    createdAt: now,
    updatedAt: now,
  });
  await wantPlace(ctx, fields.address);
  const site = await loadSite(ctx, siteId);
  const actor = await ctx.db.get("users", user._id);
  if (actor) {
    await logAudit(ctx, actor, {
      action: "maintenance_site.create",
      tableName: "maintenanceSites",
      recordId: siteId,
      entityLabel: siteLabel(site, customer),
    });
  }
  return site;
}

/** Corrige o local e leva o nome e o endereço novos ao que ainda vai acontecer lá. */
export async function updateSite(
  ctx: MutationCtx,
  user: Doc<"users">,
  siteId: Id<"maintenanceSites">,
  input: SiteInput
): Promise<void> {
  const before = await loadSite(ctx, siteId);
  const fields = cleanSite(input);
  await requireFreeName(ctx, before.customerId, fields.name, siteId);
  const now = Date.now();
  await ctx.db.patch("maintenanceSites", siteId, { ...fields, updatedAt: now });
  // Quem tinha outro endereço (a entrada dos fundos, por exemplo) continua com ele.
  const address = (current: string | undefined) =>
    current === before.address ? fields.address : current;
  for (const routine of await routinesAt(ctx, siteId)) {
    await ctx.db.patch("maintenanceRoutines", routine._id, { address: address(routine.address) });
  }
  for (const plan of await plansAt(ctx, siteId)) {
    await ctx.db.patch("maintenancePlans", plan._id, { address: address(plan.address) });
  }
  for (const order of await scheduledAt(ctx, siteId)) {
    await ctx.db.patch("serviceOrders", order._id, {
      siteName: fields.name,
      address: address(order.address),
      updatedAt: now,
    });
  }
  await wantPlace(ctx, fields.address);
  await logAudit(ctx, user, {
    action: "maintenance_site.update",
    tableName: "maintenanceSites",
    recordId: siteId,
    entityLabel: siteLabel(fields, await ctx.db.get("customers", before.customerId)),
  });
}

export async function setSiteActive(
  ctx: MutationCtx,
  user: Doc<"users">,
  siteId: Id<"maintenanceSites">,
  active: boolean
): Promise<void> {
  const site = await loadSite(ctx, siteId);
  if (site.active === active) return;
  if (active) {
    await requireFreeName(ctx, site.customerId, site.name);
  } else {
    const inUse =
      (await routinesAt(ctx, siteId)).length > 0 || (await plansAt(ctx, siteId)).length > 0;
    if (inUse) throw ruleViolation("Encerre antes a preventiva e o PMOC deste local");
    if ((await scheduledAt(ctx, siteId)).length > 0) {
      throw ruleViolation("Este local tem visita agendada. Cancele a visita antes.");
    }
  }
  await ctx.db.patch("maintenanceSites", siteId, { active, updatedAt: Date.now() });
  await logAudit(ctx, user, {
    action: active ? "maintenance_site.restore" : "maintenance_site.archive",
    tableName: "maintenanceSites",
    recordId: siteId,
    entityLabel: siteLabel(site, await ctx.db.get("customers", site.customerId)),
  });
}

/** Rotinas de preventiva em vigor no local. */
export async function routinesAt(
  ctx: QueryCtx,
  siteId: Id<"maintenanceSites">
): Promise<Doc<"maintenanceRoutines">[]> {
  const routines = await ctx.db
    .query("maintenanceRoutines")
    .withIndex("by_siteId", (q) => q.eq("siteId", siteId))
    .take(100);
  return routines.filter((routine) => routine.active);
}

/** Planos de PMOC em vigor no local. */
export async function plansAt(
  ctx: QueryCtx,
  siteId: Id<"maintenanceSites">
): Promise<Doc<"maintenancePlans">[]> {
  const plans = await ctx.db
    .query("maintenancePlans")
    .withIndex("by_siteId", (q) => q.eq("siteId", siteId))
    .take(100);
  return plans.filter((plan) => plan.active);
}

/** Visitas do local que ainda não começaram, inclusive as atrasadas. */
async function scheduledAt(
  ctx: QueryCtx,
  siteId: Id<"maintenanceSites">
): Promise<Doc<"serviceOrders">[]> {
  const DAY_MS = 24 * 60 * 60 * 1000;
  const orders = await ctx.db
    .query("serviceOrders")
    .withIndex("by_siteId_and_date", (q) =>
      q.eq("siteId", siteId).gte("date", Date.now() - 180 * DAY_MS)
    )
    .take(500);
  return orders.filter((order) => order.status === "scheduled");
}

export type SiteChoice =
  | { kind: "site"; site: Site }
  /** O cliente ainda não tem local: o primeiro sai do cadastro dele. */
  | { kind: "first"; fields: { name: string; address?: string } }
  /** Há mais de um possível, e ninguém disse qual. */
  | { kind: "unknown" };

/**
 * O local de uma visita quando ninguém o escolheu (cliente com um só, aparelho
 * com versão antiga do app, agente de fora). Um endereço digitado que não é o
 * de nenhum local do cliente não vira palpite.
 */
export async function chooseSite(
  ctx: QueryCtx,
  customer: Doc<"customers">,
  address?: string
): Promise<SiteChoice> {
  const sites = await sitesOfCustomer(ctx, customer._id);
  if (sites.length === 0) {
    const archived = await ctx.db
      .query("maintenanceSites")
      .withIndex("by_customerId", (q) => q.eq("customerId", customer._id))
      .first();
    // Alguém arquivou os locais deste cliente de propósito.
    if (archived) return { kind: "unknown" };
    return {
      kind: "first",
      fields: {
        name: clipLine(customer.name, 120) || "Local",
        address: clipLine(address || customer.address, 200) || undefined,
      },
    };
  }
  const typed = normalizeText(address ?? "");
  const same = sites.filter((site) => typed && normalizeText(site.address ?? "") === typed);
  if (same.length === 1) return { kind: "site", site: same[0] };
  const [only] = sites;
  if (sites.length === 1 && (!typed || !only.address)) return { kind: "site", site: only };
  return { kind: "unknown" };
}

/** O local escolhido, conferido, ou o que dá para saber sem perguntar. */
export async function resolveSite(
  ctx: MutationCtx,
  user: Pick<Doc<"users">, "_id">,
  customer: Doc<"customers">,
  { siteId, address }: { siteId?: Id<"maintenanceSites">; address?: string }
): Promise<Site | null> {
  if (siteId) return await requireSiteOf(ctx, siteId, customer._id);
  const choice = await chooseSite(ctx, customer, address);
  if (choice.kind === "unknown") return null;
  return choice.kind === "site" ? choice.site : await insertSite(ctx, user, customer, choice.fields);
}

export async function requireSiteOf(
  ctx: QueryCtx,
  siteId: Id<"maintenanceSites">,
  customerId: Id<"customers">
): Promise<Site> {
  const site = await loadSite(ctx, siteId);
  if (site.customerId !== customerId) throw ruleViolation("Este local é de outro cliente");
  if (!site.active) throw ruleViolation("Este local está arquivado");
  return site;
}

/** Guarda a data da última visita concluída; uma mais antiga, enviada depois, não volta a data. */
export async function rememberVisit(
  ctx: MutationCtx,
  siteId: Id<"maintenanceSites">,
  at: number
): Promise<void> {
  const site = await ctx.db.get("maintenanceSites", siteId);
  if (!site || (site.lastVisitAt ?? 0) >= at) return;
  await ctx.db.patch("maintenanceSites", siteId, { lastVisitAt: at });
}

/** O local de um registro que está sendo editado: o escolhido agora ou o que já tinha. */
export async function siteAfterEdit(
  ctx: QueryCtx,
  before: { customerId?: Id<"customers">; siteId?: Id<"maintenanceSites"> },
  chosen?: Id<"maintenanceSites">
): Promise<Site | null> {
  if (chosen && before.customerId && chosen !== before.siteId) {
    return await requireSiteOf(ctx, chosen, before.customerId);
  }
  return before.siteId ? await ctx.db.get("maintenanceSites", before.siteId) : null;
}
