import { v } from "convex/values";
import { internalMutation } from "./_generated/server";
import { packable, packedArg, packedOr } from "./lib/packedResult";
import {
  obrasGestaoMutation,
  obrasLeituraMutation,
  obrasMutation,
  obrasQuery,
  requirePermission,
} from "./lib/rbac";
import { projectStatus } from "./schema/engineering";
import {
  buildProjectHierarchy,
  buildProjectOutline,
  hierarchyReturnValidator,
  projectOutlineValidator,
} from "./model/engineering/hierarchy";
import { generateProjectLayout } from "./model/engineering/projectLayout";
import {
  archiveProject,
  backfillProjectSlugs,
  createProject,
  restoreProject,
  setProjectClientsLegacy,
  setProjectPortalUsers,
  setProjectTechnicians,
  updateProject,
  upsertProjectByLegacyNumber,
} from "./model/engineering/projectMutations";
import { createProjectWithOptionalContract } from "./model/contracts/projectContracts";
import {
  getProjectOverview,
  listAssignedTechnicians,
  listProjectOptions,
  listProjects,
} from "./model/engineering/projectOverview";
import {
  listProjectMapPins,
  projectMapPinValidator,
  requestMissingAddressLookups,
  setProjectLocation,
} from "./model/engineering/projectLocation";
import { listProjectTeams, projectTeamsValidator } from "./model/engineering/projectTeams";
import { resolveProjectSlug } from "./model/engineering/projects";
import {
  assignedTechnicianValidator,
  finalTemplateValidator,
  floorsValidator,
  layoutGenerationResultValidator,
  projectListItemValidator,
  projectOptionValidator,
  projectOverviewValidator,
  projectResolutionValidator,
  projectWithLinkedContractValidator,
} from "./model/engineering/projectValidators";

// --- Listagem de obras (com progresso por ACs) ---

export const list = obrasQuery({
  args: {
    includeArchived: v.optional(v.boolean()),
    ...packedArg,
  },
  returns: packable(v.array(projectListItemValidator)),
  handler: async (ctx, { packed, ...args }) => {
    return packedOr(packed, await listProjects(ctx, args));
  },
});

/** Obras não arquivadas, só com nome, número e cliente, para campos de escolha. */
export const listOptions = obrasQuery({
  args: packedArg,
  returns: packable(v.array(projectOptionValidator)),
  handler: async (ctx, { packed }) => packedOr(packed, await listProjectOptions(ctx)),
});

// --- Obras no mapa ---

/** Todas as obras ativas com a posição no mapa (ou por que ainda não têm). */
export const listMapPins = obrasQuery({
  args: packedArg,
  returns: packable(v.array(projectMapPinValidator)),
  handler: async (ctx, { packed }) => {
    return packedOr(packed, await listProjectMapPins(ctx));
  },
});

/** Marca o pin da obra à mão; `position: null` volta à busca pelo endereço. */
export const setLocation = obrasMutation({
  args: {
    projectId: v.id("projects"),
    position: v.union(
      v.object({ latitude: v.number(), longitude: v.number() }),
      v.null()
    ),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    await setProjectLocation(ctx, ctx.user, args);
    return null;
  },
});

/**
 * Enfileira a busca pelo endereço das obras que ainda não estão no mapa. O
 * mapa chama ao abrir (por isso basta ler obras) e um cron repete de tempos em
 * tempos; quem já foi buscado há pouco não entra de novo.
 */
export const locateByAddress = obrasLeituraMutation({
  args: {},
  returns: v.object({ scheduled: v.number() }),
  handler: async (ctx) => {
    return await requestMissingAddressLookups(ctx);
  },
});

// --- Resolução de obra por slug ou ID legado ---

export const resolve = obrasQuery({
  args: { identifier: v.string() },
  returns: v.union(projectResolutionValidator, v.null()),
  handler: async (ctx, args) => {
    return await resolveProjectSlug(ctx, args.identifier);
  },
});

export const backfillSlugs = internalMutation({
  args: {},
  returns: v.object({ updated: v.number() }),
  handler: async (ctx) => {
    return await backfillProjectSlugs(ctx);
  },
});

// --- Visão completa de uma obra (árvore andares → aptos → itens) ---

export const getOverview = obrasQuery({
  args: { projectId: v.id("projects") },
  returns: v.union(projectOverviewValidator, v.null()),
  handler: async (ctx, args) => {
    return await getProjectOverview(ctx, args.projectId);
  },
});

// --- CRUD de obra ---

export const create = obrasGestaoMutation({
  args: {
    name: v.string(),
    // Andares opcionais: obras novas podem começar vazias e usar torres.
    floors: v.optional(floorsValidator),
    customerId: v.id("customers"),
    legacyNumber: v.number(),
    client: v.optional(v.string()),
    address: v.optional(v.string()),
    status: v.optional(projectStatus),
    responsibleId: v.optional(v.id("users")),
    startDate: v.optional(v.number()),
    endDate: v.optional(v.number()),
    /** Observações livres da obra. */
    notes: v.optional(v.string()),
    /** Proposta comercial (PRC) que originou a obra, ex.: "26.37475APRC". */
    prcNumber: v.optional(v.string()),
    /** Abertura da obra no sistema legado (ms). */
    openedAt: v.optional(v.number()),
    /** Pasta da obra no SharePoint: link (https://….sharepoint.com/…) e id do item. */
    sharePointFolderUrl: v.optional(v.string()),
    sharePointFolderItemId: v.optional(v.string()),
  },
  returns: v.id("projects"),
  handler: async (ctx, args) => {
    return await createProject(ctx, ctx.user, args);
  },
});

/**
 * Cria a obra deste número (ex.: 1825) ou, se já existe, aplica os campos
 * informados (os omitidos ficam como estão). Para cargas do sistema legado:
 * repetir a chamada não duplica, e o cliente é opcional (a obra pode entrar
 * antes de o cliente estar cadastrado). Criar exige `name`.
 */
export const upsertByLegacyNumber = obrasGestaoMutation({
  args: {
    legacyNumber: v.number(),
    name: v.optional(v.string()),
    customerId: v.optional(v.id("customers")),
    client: v.optional(v.string()),
    address: v.optional(v.string()),
    status: v.optional(
      v.union(
        v.literal("planning"),
        v.literal("in_progress"),
        v.literal("completed"),
        v.literal("paused")
      )
    ),
    responsibleId: v.optional(v.id("users")),
    startDate: v.optional(v.number()),
    endDate: v.optional(v.number()),
    notes: v.optional(v.string()),
    /** Proposta comercial (PRC) que originou a obra, ex.: "26.37475APRC". */
    prcNumber: v.optional(v.string()),
    /** Abertura da obra no sistema legado (ms). */
    openedAt: v.optional(v.number()),
    /** Pasta da obra no SharePoint: link (https://….sharepoint.com/…) e id do item. */
    sharePointFolderUrl: v.optional(v.string()),
    sharePointFolderItemId: v.optional(v.string()),
  },
  returns: v.object({ projectId: v.id("projects"), created: v.boolean() }),
  handler: async (ctx, args) => {
    return await upsertProjectByLegacyNumber(ctx, ctx.user, args);
  },
});

/** Cria a obra e, se informado, vincula um contrato ainda sem obra — numa única transação. */
export const createWithOptionalContract = obrasGestaoMutation({
  args: {
    name: v.string(),
    customerId: v.id("customers"),
    legacyNumber: v.number(),
    contractId: v.optional(v.id("contracts")),
  },
  returns: projectWithLinkedContractValidator,
  handler: async (ctx, args) => {
    // Vincular um contrato existente à obra nova é edição de contrato.
    if (args.contractId) requirePermission(ctx.user, "contratos.write");
    return await createProjectWithOptionalContract(ctx, ctx.user, args);
  },
});

export const update = obrasMutation({
  args: {
    projectId: v.id("projects"),
    name: v.optional(v.string()),
    floors: v.optional(floorsValidator),
    customerId: v.optional(v.union(v.id("customers"), v.null())),
    legacyNumber: v.optional(v.number()),
    client: v.optional(v.union(v.string(), v.null())),
    address: v.optional(v.union(v.string(), v.null())),
    status: v.optional(projectStatus),
    responsibleId: v.optional(v.union(v.id("users"), v.null())),
    startDate: v.optional(v.union(v.number(), v.null())),
    endDate: v.optional(v.union(v.number(), v.null())),
    notes: v.optional(v.union(v.string(), v.null())),
    /** Proposta comercial (PRC) que originou a obra, ex.: "26.37475APRC". */
    prcNumber: v.optional(v.union(v.string(), v.null())),
    /** Abertura da obra no sistema legado (ms). */
    openedAt: v.optional(v.union(v.number(), v.null())),
    /** Pasta da obra no SharePoint: link (https://….sharepoint.com/…) e id do item. */
    sharePointFolderUrl: v.optional(v.union(v.string(), v.null())),
    sharePointFolderItemId: v.optional(v.union(v.string(), v.null())),
  },
  returns: v.id("projects"),
  handler: async (ctx, args) => {
    return await updateProject(ctx, ctx.user, args);
  },
});

// Define quais usuários do portal podem ver a obra.
export const setPortalUsers = obrasGestaoMutation({
  args: {
    projectId: v.id("projects"),
    portalUserIds: v.array(v.id("users")),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    await setProjectPortalUsers(ctx, ctx.user, args);
    return null;
  },
});

/** @deprecated Use setPortalUsers */
export const setClients = obrasGestaoMutation({
  args: {
    projectId: v.id("projects"),
    clientIds: v.array(v.id("users")),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    await setProjectClientsLegacy(ctx, ctx.user, args);
    return null;
  },
});

export const archive = obrasGestaoMutation({
  args: { projectId: v.id("projects") },
  returns: v.null(),
  handler: async (ctx, args) => {
    await archiveProject(ctx, ctx.user, args.projectId);
    return null;
  },
});

export const restore = obrasGestaoMutation({
  args: {
    projectId: v.id("projects"),
    status: v.optional(
      v.union(
        v.literal("planning"),
        v.literal("in_progress"),
        v.literal("completed"),
        v.literal("paused")
      )
    ),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    await restoreProject(ctx, ctx.user, args);
    return null;
  },
});

// Define quais técnicos podem listar QRs/equipamentos desta obra em campo.
export const setTechnicians = obrasGestaoMutation({
  args: {
    projectId: v.id("projects"),
    technicianIds: v.array(v.id("users")),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    await setProjectTechnicians(ctx, ctx.user, args);
    return null;
  },
});

// Técnicos atribuídos à obra (para UI de edição).
export const getAssignedTechnicians = obrasQuery({
  args: { projectId: v.id("projects") },
  returns: v.array(assignedTechnicianValidator),
  handler: async (ctx, args) => {
    return await listAssignedTechnicians(ctx, args.projectId);
  },
});

/** As equipes das obras em andamento e os técnicos sem obra. */
export const listTeams = obrasQuery({
  args: packedArg,
  returns: packable(projectTeamsValidator),
  handler: async (ctx, { packed }) => packedOr(packed, await listProjectTeams(ctx)),
});

/** Compatibilidade: arquiva em vez de excluir permanentemente. */
export const remove = obrasGestaoMutation({
  args: { projectId: v.id("projects") },
  returns: v.null(),
  handler: async (ctx, args) => {
    await archiveProject(ctx, ctx.user, args.projectId, {
      details: "Compat: remove → archive",
    });
    return null;
  },
});

// --- Gerador por padrão (estilo aba "Aptos") ---

export const generateLayout = obrasMutation({
  args: {
    projectId: v.id("projects"),
    // Andares onde aplicar o padrão (devem existir em project.floors).
    floors: v.array(v.number()),
    // Um template por "final" (posição). finals[0] = Final 1, etc.
    finals: v.array(finalTemplateValidator),
    // Se true, apaga unidades/itens existentes nos andares antes de gerar.
    replace: v.optional(v.boolean()),
  },
  returns: layoutGenerationResultValidator,
  handler: async (ctx, args) => {
    return await generateProjectLayout(ctx, args);
  },
});

export const getHierarchy = obrasQuery({
  args: { projectId: v.id("projects"), ...packedArg },
  returns: packable(hierarchyReturnValidator),
  handler: async (ctx, { packed, ...args }) => {
    return packedOr(packed, await buildProjectHierarchy(ctx, args.projectId));
  },
});

/** Torres, andares e ambientes com a contagem de equipamentos, sem os itens. */
export const getOutline = obrasQuery({
  args: { projectId: v.id("projects") },
  returns: projectOutlineValidator,
  handler: async (ctx, args) => await buildProjectOutline(ctx, args.projectId),
});
