import { canonicalBrazilianPhone } from "@rlpapp/shared/whatsapp/phone";
import { normalizeText } from "../kernel/text";
import type { Doc, Id } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import { isProjectArchived } from "../engineering/projects";
import {
  findCustomerByPhone,
  findLinkByContact,
  findLinkByConversation,
  findLinkByPhone,
  listProjectsForCustomer,
} from "./match";
import type {
  conversationContextValidator,
  projectOptionValidator,
} from "./validators";
import type { Infer } from "convex/values";

type ConversationContext = Infer<typeof conversationContextValidator>;
type ProjectOption = Infer<typeof projectOptionValidator>;

function projectOption(
  project: Doc<"projects">,
  customerName: string | null
): ProjectOption {
  return {
    _id: project._id,
    name: project.name,
    slug: project.slug ?? project._id,
    legacyNumber: project.legacyNumber ?? null,
    status: project.status ?? null,
    address: project.address ?? null,
    customerId: project.customerId ?? null,
    customerName,
  };
}

async function customerNameOf(
  ctx: QueryCtx,
  customerId: Id<"customers"> | undefined
): Promise<string | null> {
  if (!customerId) return null;
  const customer = await ctx.db.get("customers", customerId);
  return customer?.name ?? null;
}

export async function searchProjects(
  ctx: QueryCtx,
  search: string
): Promise<ProjectOption[]> {
  const term = normalizeText(search);
  const projects = await ctx.db.query("projects").order("desc").take(200);
  const matches = projects.filter((project) => {
    if (isProjectArchived(project)) return false;
    if (!term) return true;
    const hay = `${project.name} ${project.legacyNumber ?? ""} ${project.client ?? ""}`;
    return normalizeText(hay).includes(term) || (project.slug ?? "").includes(search.trim());
  });
  const sliced = matches.slice(0, 20);
  return await Promise.all(
    sliced.map(async (project) =>
      projectOption(project, await customerNameOf(ctx, project.customerId))
    )
  );
}

async function projectHistory(ctx: QueryCtx, project: Doc<"projects">) {
  const customerName = await customerNameOf(ctx, project.customerId);
  const contracts = await ctx.db
    .query("contracts")
    .withIndex("by_project", (q) => q.eq("projectId", project._id))
    .take(20);
  const medicoes = await ctx.db
    .query("medicoes")
    .withIndex("by_project", (q) => q.eq("projectId", project._id))
    .take(20);
  const takeoffs = await ctx.db
    .query("takeoffs")
    .withIndex("by_project", (q) => q.eq("projectId", project._id))
    .take(20);
  const quotes = await ctx.db
    .query("quoteProposals")
    .withIndex("by_projectId_and_receivedAt", (q) => q.eq("projectId", project._id))
    .order("desc")
    .take(10);
  const requests = await ctx.db
    .query("inventoryRequests")
    .withIndex("by_project", (q) => q.eq("projectId", project._id))
    .order("desc")
    .take(10);

  const clientContracts = contracts.filter(
    (contract) => contract.direction !== "contractor_hire"
  );
  const contractTotalCents = clientContracts.reduce(
    (sum, contract) => sum + contract.valueCents,
    0
  );
  const receivedTotalCents = medicoes.reduce(
    (sum, row) => sum + (row.receivedCents ?? (row.status === "paga" ? row.amountCents : 0)),
    0
  );

  return {
    project: projectOption(project, customerName),
    startDate: project.startDate ?? null,
    endDate: project.endDate ?? null,
    notes: project.notes ?? null,
    contracts: clientContracts.map((contract) => ({
      _id: contract._id,
      title: contract.title,
      contractNumber: contract.contractNumber ?? null,
      direction: contract.direction ?? null,
      valueCents: contract.valueCents,
      signedAt: contract.signedAt ?? null,
      projectId: contract.projectId ?? null,
    })),
    medicoes: medicoes
      .sort((a, b) => b.referenceDate - a.referenceDate)
      .slice(0, 8)
      .map((row) => ({
        _id: row._id,
        sequence: row.sequence,
        description: row.description ?? null,
        amountCents: row.amountCents,
        status: row.status,
        referenceDate: row.referenceDate,
        receivedCents: row.receivedCents ?? null,
      })),
    takeoffs: takeoffs
      .sort((a, b) => (b.publishedAt ?? b.createdAt) - (a.publishedAt ?? a.createdAt))
      .slice(0, 8)
      .map((takeoff) => {
        const sheets = takeoff.budget?.sheets ?? [];
        const totalCents = sheets.reduce((sum, sheet) => sum + sheet.proposalCents, 0);
        return {
          _id: takeoff._id,
          name: takeoff.name,
          status: takeoff.status ?? null,
          publishedAt: takeoff.publishedAt ?? null,
          totalCents: sheets.length > 0 ? totalCents : null,
          proposalNumber: takeoff.budget?.proposalNumber ?? null,
        };
      }),
    quotes: quotes.map((quote) => ({
      _id: quote._id,
      supplierName: quote.supplierNameRaw ?? null,
      receivedAt: quote.receivedAt,
      reference: quote.reference ?? null,
    })),
    requests: requests.map((request) => ({
      _id: request._id,
      status: request.status,
      createdAt: request.createdAt,
      notes: request.notes ?? null,
    })),
    contractTotalCents,
    receivedTotalCents,
  };
}

export async function getConversationContext(
  ctx: QueryCtx,
  input: {
    chatwootConversationId: number;
    chatwootContactId?: number;
    phone?: string;
  }
): Promise<ConversationContext> {
  const link = await findLinkByConversation(ctx, input.chatwootConversationId);
  // Conversa nova de um contato já vinculado em outra conversa herda o vínculo
  // como sugestão; "Desvincular" só age sobre o vínculo desta conversa.
  const inherited = link
    ? null
    : ((input.chatwootContactId != null
        ? await findLinkByContact(ctx, input.chatwootContactId)
        : null) ?? (input.phone ? await findLinkByPhone(ctx, input.phone) : null));

  let matchKind: ConversationContext["matchKind"] = link
    ? "link"
    : inherited
      ? "contact"
      : "none";
  let customer: Doc<"customers"> | null = null;
  let matchedContactName: string | null = null;
  let matchedContactPhone: string | null = null;

  const linkedCustomerId = link?.customerId ?? inherited?.customerId;
  if (linkedCustomerId) {
    customer = await ctx.db.get("customers", linkedCustomerId);
  }

  if (!customer && input.phone) {
    const phoneMatch = await findCustomerByPhone(ctx, input.phone);
    if (phoneMatch) {
      customer = phoneMatch.customer;
      matchedContactName = phoneMatch.contact?.name ?? null;
      matchedContactPhone = phoneMatch.phone;
      if (matchKind === "none") matchKind = "phone";
    }
  }

  const projects = customer
    ? await listProjectsForCustomer(ctx, customer._id)
    : [];
  const projectId =
    link?.projectId ??
    inherited?.projectId ??
    (projects.length === 1 ? projects[0]._id : undefined);
  const selected =
    projectId != null ? await ctx.db.get("projects", projectId) : null;

  return {
    link: link
      ? {
          _id: link._id,
          chatwootConversationId: link.chatwootConversationId,
          chatwootContactId: link.chatwootContactId ?? null,
          phoneNormalized:
            link.phoneNormalized ?? canonicalBrazilianPhone(input.phone ?? "") ?? null,
          customerId: link.customerId ?? null,
          projectId: link.projectId ?? null,
        }
      : null,
    customer: customer
      ? {
          _id: customer._id,
          name: customer.name,
          legalName: customer.legalName ?? null,
          phone: customer.phone ?? null,
          email: customer.email ?? null,
          taxId: customer.taxId ?? null,
          address: customer.address ?? null,
          notes: customer.notes ?? null,
          matchedContactName,
          matchedContactPhone,
        }
      : null,
    matchKind,
    projects: await Promise.all(
      projects.map(async (project) =>
        projectOption(project, customer?.name ?? null)
      )
    ),
    history: selected && !selected.archivedAt ? await projectHistory(ctx, selected) : null,
  };
}
