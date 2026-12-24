import { inventoryRequestDisplayStatus } from "@rlpapp/shared/estoque/requests";
import { canonicalBrazilianPhone } from "@rlpapp/shared/whatsapp/phone";
import { normalizeText } from "../kernel/text";
import type { Doc, Id } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import { forbidden } from "../../lib/accessErrors";
import { hasPermission, type Permission } from "../../lib/rbac";
import { isProjectArchived } from "../engineering/projects";
import {
  findContactForCustomer,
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
import { loadRequestProgress } from "../inventory/requestRecord";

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

const SEARCH_LIMIT = 20;

export async function searchProjects(
  ctx: QueryCtx,
  user: Doc<"users">,
  search: string
): Promise<ProjectOption[]> {
  if (!hasPermission(user, "obras.read")) {
    throw forbidden("Buscar obras exige a permissão de ver obras.", "obras.read");
  }
  const term = normalizeText(search);
  // Sem índice de busca em projects: percorre da mais recente até achar
  // SEARCH_LIMIT obras, então uma obra antiga também aparece.
  const matches: Doc<"projects">[] = [];
  for await (const project of ctx.db.query("projects").order("desc")) {
    if (isProjectArchived(project)) continue;
    const hay = `${project.name} ${project.legacyNumber ?? ""} ${project.client ?? ""}`;
    if (
      !term ||
      normalizeText(hay).includes(term) ||
      (project.slug ?? "").includes(search.trim())
    ) {
      matches.push(project);
      if (matches.length >= SEARCH_LIMIT) break;
    }
  }
  return await Promise.all(
    matches.map(async (project) =>
      projectOption(project, await customerNameOf(ctx, project.customerId))
    )
  );
}

// Itens de cada seção mostrados no painel; os totais somam todos os registros.
const DOSSIER_ITEMS = 8;

async function projectHistory(
  ctx: QueryCtx,
  user: Doc<"users">,
  project: Doc<"projects">
) {
  const customerName = await customerNameOf(ctx, project.customerId);
  const can = (permission: Permission) => hasPermission(user, permission);

  // Só o lado do cliente: contratos de empreiteiro e as medições deles ficam de fora.
  const clientContracts = (
    // eslint-disable-next-line @convex-dev/no-collect-in-query -- uma obra tem poucas dezenas
    await ctx.db
      .query("contracts")
      .withIndex("by_project", (q) => q.eq("projectId", project._id))
      .collect()
  ).filter((contract) => contract.direction !== "contractor_hire");
  const clientContractIds = new Set(clientContracts.map((contract) => contract._id));
  const contracts = can("contratos.read") ? clientContracts : null;
  const medicoes = can("medicoes.read")
    ? (
        // eslint-disable-next-line @convex-dev/no-collect-in-query -- uma obra tem poucas dezenas
        await ctx.db
          .query("medicoes")
          .withIndex("by_project", (q) => q.eq("projectId", project._id))
          .collect()
      ).filter((row) => clientContractIds.has(row.contractId))
    : null;
  const takeoffs = can("suprimentos.read")
    ? // eslint-disable-next-line @convex-dev/no-collect-in-query -- uma obra tem poucas dezenas
      await ctx.db
        .query("takeoffs")
        .withIndex("by_project", (q) => q.eq("projectId", project._id))
        .collect()
    : null;
  const quotes = can("suprimentos.read")
    ? await ctx.db
        .query("quoteProposals")
        .withIndex("by_projectId_and_receivedAt", (q) => q.eq("projectId", project._id))
        .order("desc")
        .take(DOSSIER_ITEMS)
    : null;
  const requests = can("estoque.read")
    ? await ctx.db
        .query("inventoryRequests")
        .withIndex("by_project", (q) => q.eq("projectId", project._id))
        .order("desc")
        .take(DOSSIER_ITEMS)
    : null;

  return {
    project: projectOption(project, customerName),
    startDate: project.startDate ?? null,
    endDate: project.endDate ?? null,
    notes: project.notes ?? null,
    contracts:
      contracts
        ?.sort((a, b) => (b.signedAt ?? b.createdAt) - (a.signedAt ?? a.createdAt))
        .slice(0, DOSSIER_ITEMS)
        .map((contract) => ({
          _id: contract._id,
          title: contract.title,
          contractNumber: contract.contractNumber ?? null,
          direction: contract.direction ?? null,
          valueCents: contract.valueCents,
          signedAt: contract.signedAt ?? null,
          projectId: contract.projectId ?? null,
        })) ?? null,
    medicoes:
      medicoes
        ?.sort((a, b) => b.referenceDate - a.referenceDate)
        .slice(0, DOSSIER_ITEMS)
        .map((row) => ({
          _id: row._id,
          sequence: row.sequence,
          description: row.description ?? null,
          amountCents: row.amountCents,
          status: row.status,
          referenceDate: row.referenceDate,
          receivedCents: row.receivedCents ?? null,
        })) ?? null,
    takeoffs:
      takeoffs
        ?.sort((a, b) => (b.publishedAt ?? b.createdAt) - (a.publishedAt ?? a.createdAt))
        .slice(0, DOSSIER_ITEMS)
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
        }) ?? null,
    quotes:
      quotes?.map((quote) => ({
        _id: quote._id,
        supplierName: quote.supplierNameRaw ?? null,
        receivedAt: quote.receivedAt,
        reference: quote.reference ?? null,
      })) ?? null,
    requests: requests
      ? await Promise.all(
          requests.map(async (request) => ({
            _id: request._id,
            status: request.status,
            displayStatus: inventoryRequestDisplayStatus({
              status: request.status,
              items: await loadRequestProgress(ctx, request),
            }),
            createdAt: request.createdAt,
            notes: request.notes ?? null,
          }))
        )
      : null,
    contractTotalCents:
      contracts?.reduce((sum, contract) => sum + contract.valueCents, 0) ?? null,
    // Mesma regra do "Pago" da tela de medições.
    paidTotalCents:
      medicoes?.reduce((sum, row) => sum + (row.status === "paga" ? row.amountCents : 0), 0) ??
      null,
  };
}

export async function getConversationContext(
  ctx: QueryCtx,
  user: Doc<"users">,
  input: {
    chatwootConversationId: number;
    /** Linha de quem pede: vínculo de outra linha não vira sugestão. */
    viewerInboxId: number;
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
        ? await findLinkByContact(ctx, input.chatwootContactId, input.viewerInboxId)
        : null) ??
      (input.phone ? await findLinkByPhone(ctx, input.phone, input.viewerInboxId) : null));

  let matchKind: ConversationContext["matchKind"] = link
    ? "link"
    : inherited
      ? "contact"
      : "none";
  let customer: Doc<"customers"> | null = null;
  let matchedContact: Doc<"customerContacts"> | null = null;
  let matchedContactPhone: string | null = null;

  const canSeeBudgets = hasPermission(user, "orcamentos.quadro.read");
  const budgetCardId = canSeeBudgets ? link?.budgetCardId : undefined;
  const budget = budgetCardId ? await ctx.db.get("budgetCards", budgetCardId) : null;
  const linkedProjectId = link?.projectId ?? inherited?.projectId;
  const linkedProject =
    linkedProjectId != null ? await ctx.db.get("projects", linkedProjectId) : null;
  // A obra pode ter mudado de cliente depois do vínculo; vale o cliente atual dela.
  const linkedCustomerId =
    linkedProject?.customerId ?? budget?.customerId ?? link?.customerId ?? inherited?.customerId;
  if (linkedCustomerId) {
    customer = await ctx.db.get("customers", linkedCustomerId);
  }

  if (!customer && input.phone) {
    const phoneMatch = await findCustomerByPhone(ctx, input.phone);
    if (phoneMatch) {
      customer = phoneMatch.customer;
      matchedContact = phoneMatch.contact;
      matchedContactPhone = phoneMatch.phone;
      if (matchKind === "none") matchKind = "phone";
    }
  }

  const canSeeCustomerDetails = hasPermission(user, "cadastros.read");
  if (canSeeCustomerDetails && customer && input.phone && !matchedContact) {
    matchedContact = await findContactForCustomer(ctx, customer._id, input.phone);
    matchedContactPhone = matchedContact?.phone ?? matchedContactPhone;
  }
  const canSeeProjects = hasPermission(user, "obras.read");
  const projects =
    customer && canSeeProjects ? await listProjectsForCustomer(ctx, customer._id) : [];
  const selected = !canSeeProjects
    ? null
    : (linkedProject ??
      (!link && linkedProjectId == null && projects.length === 1 ? (projects[0] ?? null) : null));

  return {
    link: link
      ? {
          _id: link._id,
          chatwootConversationId: link.chatwootConversationId,
          chatwootContactId: link.chatwootContactId ?? null,
          phoneNormalized:
            link.phoneNormalized ?? canonicalBrazilianPhone(input.phone ?? "") ?? null,
          customerId: link.customerId ?? null,
          budgetCardId: budgetCardId ?? null,
          projectId: canSeeProjects ? (link.projectId ?? null) : null,
        }
      : null,
    customer: customer
      ? {
          _id: customer._id,
          name: customer.name,
          ...(canSeeCustomerDetails
            ? {
                legalName: customer.legalName ?? null,
                phone: customer.phone ?? null,
                email: customer.email ?? null,
                taxId: customer.taxId ?? null,
                address: customer.address ?? null,
                notes: customer.notes ?? null,
                matchedContactId: matchedContact?._id ?? null,
                matchedContactName: matchedContact?.name ?? null,
                matchedContactRole: matchedContact?.role ?? null,
                matchedContactEmail: matchedContact?.email ?? null,
                matchedContactPhone,
              }
            : {
                legalName: null,
                phone: null,
                email: null,
                taxId: null,
                address: null,
                notes: null,
                matchedContactId: null,
                matchedContactRole: null,
                matchedContactEmail: null,
                matchedContactName: null,
                matchedContactPhone: null,
              }),
        }
      : null,
    matchKind,
    projects: await Promise.all(
      projects.map(async (project) =>
        projectOption(project, customer?.name ?? null)
      )
    ),
    history: selected && !isProjectArchived(selected) ? await projectHistory(ctx, user, selected) : null,
    access: { customerDetails: canSeeCustomerDetails, projects: canSeeProjects },
  };
}
