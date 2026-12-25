import { v, type Infer } from "convex/values";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { logAudit } from "../../lib/audit";
import { notFound, ruleViolation } from "../../lib/domainErrors";
import { hasPermission } from "../../lib/rbac";
import { cleanLine } from "./input";
import { userName, type UserNames } from "./orders";
import { isPublicToken, newPublicToken } from "./publicToken";
import { requireSiteOf } from "./sites";

// Links da página do cliente, pelo lado do escritório: criar, prorrogar e
// desativar. Cada link vale para uma pessoa e tem prazo.

const MAX_LINKS = 1000;
const MAX_LINKS_PER_CUSTOMER = 20;
const HOUR_MS = 60 * 60 * 1000;

export const linkMonths = v.union(v.literal(3), v.literal(6), v.literal(12));

export const customerLinkValidator = v.object({
  _id: v.id("customerLinks"),
  customerId: v.id("customers"),
  customerName: v.string(),
  // O único local que o link mostra; `null`: todos os do cliente.
  siteName: v.union(v.string(), v.null()),
  label: v.string(),
  // Só para quem gerencia as OS: ter o token é ter o acesso.
  token: v.union(v.string(), v.null()),
  state: v.union(v.literal("active"), v.literal("expired"), v.literal("revoked")),
  expiresAt: v.number(),
  lastOpenedAt: v.union(v.number(), v.null()),
  createdByName: v.string(),
  createdAt: v.number(),
});

type LinkState = Infer<typeof customerLinkValidator>["state"];
type LinkOwner = {
  customer: Doc<"customers"> | null;
  site: Doc<"maintenanceSites"> | null;
};

async function ownerOf(ctx: QueryCtx, link: Doc<"customerLinks">): Promise<LinkOwner> {
  return {
    customer: await ctx.db.get("customers", link.customerId),
    site: link.siteId ? await ctx.db.get("maintenanceSites", link.siteId) : null,
  };
}

/**
 * O link para junto com o que ele mostra: cliente inativo, local arquivado ou
 * local que passou para outro cliente.
 */
function linkState(
  link: Doc<"customerLinks">,
  { customer, site }: LinkOwner,
  now: number
): LinkState {
  if (link.revokedAt !== undefined || !customer?.active) return "revoked";
  if (link.siteId && (!site?.active || site.customerId !== link.customerId)) return "revoked";
  return link.expiresAt <= now ? "expired" : "active";
}

export type OpenedLink = {
  link: Doc<"customerLinks">;
  customer: Doc<"customers">;
  site: Doc<"maintenanceSites"> | null;
};

/** O link e o que ele mostra, ou `null` quando não abre: desativado, vencido ou inexistente. */
export async function openLink(ctx: QueryCtx, token: string): Promise<OpenedLink | null> {
  if (!isPublicToken(token)) return null;
  const link = await ctx.db
    .query("customerLinks")
    .withIndex("by_token", (q) => q.eq("token", token))
    .unique();
  if (!link) return null;
  const owner = await ownerOf(ctx, link);
  if (!owner.customer || linkState(link, owner, Date.now()) !== "active") return null;
  return { link, customer: owner.customer, site: owner.site };
}

export async function listLinks(
  ctx: QueryCtx,
  user: Doc<"users">
): Promise<Infer<typeof customerLinkValidator>[]> {
  const links = await ctx.db.query("customerLinks").order("desc").take(MAX_LINKS);
  const canShare = hasPermission(user, "ordens.write");
  const names: UserNames = new Map();
  const now = Date.now();
  const rows = [];
  for (const link of links) {
    const owner = await ownerOf(ctx, link);
    const state = linkState(link, owner, now);
    rows.push({
      _id: link._id,
      customerId: link.customerId,
      customerName: owner.customer?.name ?? "Cliente removido",
      siteName: owner.site?.name ?? null,
      label: link.label,
      token: canShare && state === "active" ? link.token : null,
      state,
      expiresAt: link.expiresAt,
      lastOpenedAt: link.lastOpenedAt ?? null,
      createdByName: await userName(ctx, names, link.createdByUserId),
      createdAt: link.createdAt,
    });
  }
  return rows;
}

function expiry(months: Infer<typeof linkMonths>): number {
  const date = new Date(Date.now());
  date.setUTCMonth(date.getUTCMonth() + months);
  return date.getTime();
}

async function loadLink(ctx: QueryCtx, linkId: Id<"customerLinks">) {
  const link = await ctx.db.get("customerLinks", linkId);
  if (!link) throw notFound("Link não encontrado");
  const owner = await ownerOf(ctx, link);
  return { link, owner, entityLabel: `${owner.customer?.name ?? "Cliente removido"} · ${link.label}` };
}

export async function createLink(
  ctx: MutationCtx,
  user: Doc<"users">,
  input: {
    customerId: Id<"customers">;
    siteId?: Id<"maintenanceSites">;
    label: string;
    months: Infer<typeof linkMonths>;
  }
): Promise<Id<"customerLinks">> {
  const customer = await ctx.db.get("customers", input.customerId);
  if (!customer) throw notFound("Cliente não encontrado");
  if (!customer.active) throw ruleViolation("Este cliente está inativo no cadastro");
  if (input.siteId) await requireSiteOf(ctx, input.siteId, customer._id);
  const label = cleanLine(input.label, 80, "Para quem");
  if (!label) throw ruleViolation("Diga para quem é o link");
  const now = Date.now();
  const existing = await ctx.db
    .query("customerLinks")
    .withIndex("by_customerId", (q) => q.eq("customerId", customer._id))
    .take(MAX_LINKS);
  const active = existing.filter((link) => !link.revokedAt && link.expiresAt > now);
  if (active.length >= MAX_LINKS_PER_CUSTOMER) {
    throw ruleViolation(
      `Este cliente já tem ${MAX_LINKS_PER_CUSTOMER} links ativos. Desative um antes de criar outro.`
    );
  }
  const linkId = await ctx.db.insert("customerLinks", {
    customerId: customer._id,
    siteId: input.siteId,
    label,
    token: newPublicToken(),
    expiresAt: expiry(input.months),
    createdByUserId: user._id,
    createdAt: now,
  });
  await logAudit(ctx, user, {
    action: "customer_link.create",
    tableName: "customerLinks",
    recordId: linkId,
    entityLabel: `${customer.name} · ${label}`,
  });
  return linkId;
}

/** Dá mais prazo ao mesmo link, contado de hoje. O cliente continua com o que já tem. */
export async function extendLink(
  ctx: MutationCtx,
  user: Doc<"users">,
  input: { linkId: Id<"customerLinks">; months: Infer<typeof linkMonths> }
): Promise<void> {
  const { link, owner, entityLabel } = await loadLink(ctx, input.linkId);
  if (linkState(link, owner, Date.now()) === "revoked") {
    throw ruleViolation("Este link foi desativado. Crie outro.");
  }
  await ctx.db.patch("customerLinks", link._id, { expiresAt: expiry(input.months) });
  await logAudit(ctx, user, {
    action: "customer_link.extend",
    tableName: "customerLinks",
    recordId: link._id,
    entityLabel,
  });
}

/** O link para de abrir na hora e não volta. */
export async function revokeLink(
  ctx: MutationCtx,
  user: Doc<"users">,
  linkId: Id<"customerLinks">
): Promise<void> {
  const { link, entityLabel } = await loadLink(ctx, linkId);
  if (link.revokedAt !== undefined) return;
  await ctx.db.patch("customerLinks", linkId, { revokedAt: Date.now() });
  await logAudit(ctx, user, {
    action: "customer_link.revoke",
    tableName: "customerLinks",
    recordId: linkId,
    entityLabel,
  });
}

/** Guarda quando a página foi aberta, no máximo uma gravação por hora. */
export async function markLinkOpened(ctx: MutationCtx, token: string): Promise<void> {
  const opened = await openLink(ctx, token);
  if (!opened) return;
  const now = Date.now();
  if (now - (opened.link.lastOpenedAt ?? 0) < HOUR_MS) return;
  await ctx.db.patch("customerLinks", opened.link._id, { lastOpenedAt: now });
}
