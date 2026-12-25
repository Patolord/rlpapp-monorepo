import { notify } from "../notifications/notify";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { diffFields, logAudit } from "../../lib/audit";
import { hasRole } from "../../lib/rbac";
import { normalizeFloors } from "./floors";
import { onProjectAddressChanged } from "./projectLocation";
import { assertUniqueLegacyNumber, isProjectArchived } from "./projects";
import { generateUniqueProjectSlug } from "./slug";
import { notFound, ruleViolation } from "../../lib/domainErrors";

type ProjectStatus = NonNullable<Doc<"projects">["status"]>;
type FloorInput = { number: number; label: string };

/** Dados da obra no sistema legado e no SharePoint (P1 da carga de OCs). */
export type ProjectLegacyFields = {
  prcNumber?: string | null;
  openedAt?: number | null;
  sharePointFolderUrl?: string | null;
  sharePointFolderItemId?: string | null;
};

export type CreateProjectInput = ProjectLegacyFields & {
  name: string;
  floors?: FloorInput[];
  /** Obrigatório no app; a carga por número (upsertByLegacyNumber) pode criar sem. */
  customerId?: Id<"customers">;
  legacyNumber: number;
  client?: string;
  address?: string;
  status?: ProjectStatus;
  responsibleId?: Id<"users">;
  startDate?: number;
  endDate?: number;
  notes?: string;
};

export type UpdateProjectInput = ProjectLegacyFields & {
  projectId: Id<"projects">;
  name?: string;
  floors?: FloorInput[];
  customerId?: Id<"customers"> | null;
  legacyNumber?: number;
  client?: string | null;
  address?: string | null;
  status?: ProjectStatus;
  responsibleId?: Id<"users"> | null;
  startDate?: number | null;
  endDate?: number | null;
  notes?: string | null;
};

export type RestoreProjectInput = {
  projectId: Id<"projects">;
  status?: Exclude<ProjectStatus, "archived">;
};

function projectSnapshot(project: Doc<"projects">) {
  return {
    name: project.name,
    legacyNumber: project.legacyNumber,
    customerId: project.customerId,
    client: project.client,
    address: project.address,
    status: project.status,
    responsibleId: project.responsibleId,
    startDate: project.startDate,
    endDate: project.endDate,
    notes: project.notes,
    prcNumber: project.prcNumber,
    openedAt: project.openedAt,
    sharePointFolderUrl: project.sharePointFolderUrl,
    sharePointFolderItemId: project.sharePointFolderItemId,
    portalUserIds: project.portalUserIds,
    clientIds: project.clientIds,
    archivedAt: project.archivedAt,
  };
}

const MAX_PROJECT_NOTES_LENGTH = 4000;

function normalizeProjectNotes(notes: string | undefined): string | undefined {
  const trimmed = notes?.trim();
  if (!trimmed) return undefined;
  if (trimmed.length > MAX_PROJECT_NOTES_LENGTH) {
    throw ruleViolation(
      `As observações da obra devem ter até ${MAX_PROJECT_NOTES_LENGTH} caracteres`
    );
  }
  return trimmed;
}

function cleanPrcNumber(value: string | null | undefined): string | undefined {
  const trimmed = value?.trim().toUpperCase();
  if (!trimmed) return undefined;
  if (trimmed.length > 40) {
    throw ruleViolation("O número da proposta (PRC) deve ter até 40 caracteres");
  }
  return trimmed;
}

/** Datas antes de 1990 ou mais de um ano à frente são erro de digitação. */
function cleanOpenedAt(value: number | null | undefined): number | undefined {
  if (value === null || value === undefined) return undefined;
  if (
    !Number.isFinite(value) ||
    value < Date.UTC(1990, 0, 1) ||
    value > Date.now() + 366 * 24 * 60 * 60 * 1000
  ) {
    throw ruleViolation("Data de abertura da obra fora do intervalo aceito (1990 até um ano à frente)");
  }
  return value;
}

function cleanSharePointFolderUrl(value: string | null | undefined): string | undefined {
  const trimmed = value?.trim();
  if (!trimmed) return undefined;
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw ruleViolation("Link da pasta do SharePoint inválido");
  }
  if (url.protocol !== "https:" || !url.hostname.endsWith(".sharepoint.com")) {
    throw ruleViolation(
      "A pasta da obra deve ser um link do SharePoint da empresa (https://….sharepoint.com/…)"
    );
  }
  return trimmed;
}

function cleanFolderItemId(value: string | null | undefined): string | undefined {
  const trimmed = value?.trim();
  if (!trimmed) return undefined;
  if (trimmed.length > 200) throw ruleViolation("Id do item do SharePoint longo demais");
  return trimmed;
}

/** Os campos legados informados, tratados (omitido fica de fora; null apaga). */
function legacyFieldUpdates(args: ProjectLegacyFields): Partial<Doc<"projects">> {
  const updates: Record<string, unknown> = {};
  if (args.prcNumber !== undefined) updates.prcNumber = cleanPrcNumber(args.prcNumber);
  if (args.openedAt !== undefined) updates.openedAt = cleanOpenedAt(args.openedAt);
  if (args.sharePointFolderUrl !== undefined) {
    updates.sharePointFolderUrl = cleanSharePointFolderUrl(args.sharePointFolderUrl);
  }
  if (args.sharePointFolderItemId !== undefined) {
    updates.sharePointFolderItemId = cleanFolderItemId(args.sharePointFolderItemId);
  }
  return updates as Partial<Doc<"projects">>;
}

async function assertActiveCustomer(
  ctx: MutationCtx,
  customerId: Id<"customers">
): Promise<void> {
  const customer = await ctx.db.get("customers", customerId);
  if (!customer) throw notFound("Cliente não encontrado");
  if (customer.archivedAt || !customer.active) {
    throw ruleViolation("Cliente inativo — selecione outro ou restaure o cliente");
  }
}

// --- Criação ---

export async function createProject(
  ctx: MutationCtx,
  user: Doc<"users">,
  args: CreateProjectInput
): Promise<Id<"projects">> {
  const name = args.name.trim();
  if (!name) throw ruleViolation("O nome da obra é obrigatório");

  if (args.customerId) await assertActiveCustomer(ctx, args.customerId);
  await assertUniqueLegacyNumber(ctx, args.legacyNumber);
  const legacyFields = legacyFieldUpdates(args);

  const slug = await generateUniqueProjectSlug(ctx, name);

  const projectId = await ctx.db.insert("projects", {
    name,
    slug,
    floors: args.floors ? normalizeFloors(args.floors) : [],
    customerId: args.customerId,
    legacyNumber: args.legacyNumber,
    client: args.client?.trim() || undefined,
    address: args.address?.trim() || undefined,
    status: args.status ?? "planning",
    responsibleId: args.responsibleId,
    startDate: args.startDate,
    endDate: args.endDate,
    notes: normalizeProjectNotes(args.notes),
    ...legacyFields,
    createdAt: Date.now(),
  });
  if (args.address?.trim()) await onProjectAddressChanged(ctx, projectId);
  await logAudit(ctx, user, {
    action: "create",
    tableName: "projects",
    recordId: projectId,
    entityLabel: name,
    details: name,
    snapshotAfter: {
      name,
      customerId: args.customerId,
      legacyNumber: args.legacyNumber,
    },
  });
  return projectId;
}

// --- Edição ---

export async function updateProject(
  ctx: MutationCtx,
  user: Doc<"users">,
  args: UpdateProjectInput
): Promise<Id<"projects">> {
  const project = await ctx.db.get("projects", args.projectId);
  if (!project) throw notFound("Obra não encontrada");
  if (isProjectArchived(project)) {
    throw ruleViolation("Obra arquivada — restaure antes de editar");
  }

  const before = projectSnapshot(project);
  const updates: Record<string, unknown> = {};
  if (args.name !== undefined) {
    const name = args.name.trim();
    if (!name) throw ruleViolation("O nome da obra é obrigatório");
    updates.name = name;
  }
  if (args.floors !== undefined) {
    updates.floors = normalizeFloors(args.floors);
  }
  if (args.customerId !== undefined) {
    if (args.customerId === null) {
      throw ruleViolation("A obra precisa estar vinculada a um cliente");
    }
    await assertActiveCustomer(ctx, args.customerId);
    updates.customerId = args.customerId;
  }
  if (args.legacyNumber !== undefined) {
    await assertUniqueLegacyNumber(ctx, args.legacyNumber, args.projectId);
    updates.legacyNumber = args.legacyNumber;
  }
  if (args.client !== undefined) {
    updates.client = args.client === null ? undefined : args.client.trim() || undefined;
  }
  if (args.address !== undefined) {
    updates.address =
      args.address === null ? undefined : args.address.trim() || undefined;
  }
  if (args.status !== undefined) {
    if (args.status === "archived") {
      throw ruleViolation("Use archive para arquivar a obra");
    }
    updates.status = args.status;
  }
  if (args.responsibleId !== undefined) {
    updates.responsibleId = args.responsibleId === null ? undefined : args.responsibleId;
  }
  if (args.startDate !== undefined) {
    updates.startDate = args.startDate === null ? undefined : args.startDate;
  }
  if (args.endDate !== undefined) {
    updates.endDate = args.endDate === null ? undefined : args.endDate;
  }
  if (args.notes !== undefined) {
    updates.notes = normalizeProjectNotes(args.notes ?? undefined);
  }
  Object.assign(updates, legacyFieldUpdates(args));

  await ctx.db.patch("projects", args.projectId, updates);
  if ("address" in updates && updates.address !== project.address) {
    await onProjectAddressChanged(ctx, args.projectId);
  }
  const afterDoc = await ctx.db.get("projects", args.projectId);
  await logAudit(ctx, user, {
    action: "update",
    tableName: "projects",
    recordId: args.projectId,
    entityLabel: afterDoc?.name ?? project.name,
    changes: diffFields(before, projectSnapshot(afterDoc!), [
      "name",
      "legacyNumber",
      "customerId",
      "client",
      "address",
      "status",
      "responsibleId",
      "startDate",
      "endDate",
      "notes",
      "prcNumber",
      "openedAt",
      "sharePointFolderUrl",
      "sharePointFolderItemId",
      "portalUserIds",
      "clientIds",
      "archivedAt",
    ]),
    snapshotBefore: before,
    snapshotAfter: afterDoc ? projectSnapshot(afterDoc) : undefined,
  });
  return args.projectId;
}

export type UpsertProjectByLegacyNumberInput = ProjectLegacyFields & {
  legacyNumber: number;
  /** Obrigatório só para criar. */
  name?: string;
  customerId?: Id<"customers">;
  client?: string;
  address?: string;
  status?: Exclude<ProjectStatus, "archived">;
  responsibleId?: Id<"users">;
  startDate?: number;
  endDate?: number;
  notes?: string;
};

/**
 * Cria a obra deste número ou, se ela já existe, aplica os campos informados
 * (os omitidos ficam como estão). O cliente é opcional: a carga do legado
 * cadastra obras cujo cliente ainda não está no app, e ele é vinculado depois.
 */
export async function upsertProjectByLegacyNumber(
  ctx: MutationCtx,
  user: Doc<"users">,
  args: UpsertProjectByLegacyNumberInput
): Promise<{ projectId: Id<"projects">; created: boolean }> {
  const matches = await ctx.db
    .query("projects")
    .withIndex("by_legacy_number", (q) => q.eq("legacyNumber", args.legacyNumber))
    .take(2);
  if (matches.length > 1) {
    throw ruleViolation(`Há mais de uma obra com o número ${args.legacyNumber}; corrija o cadastro`);
  }
  const existing = matches[0];
  if (!existing) {
    if (!args.name?.trim()) {
      throw ruleViolation(`Informe o nome para cadastrar a obra ${args.legacyNumber}`);
    }
    const projectId = await createProject(ctx, user, { ...args, name: args.name });
    return { projectId, created: true };
  }
  const { legacyNumber: _legacyNumber, ...fields } = args;
  await updateProject(ctx, user, { ...fields, projectId: existing._id });
  return { projectId: existing._id, created: false };
}

// --- Acessos (portal e técnicos) ---

async function replacePortalUsers(
  ctx: MutationCtx,
  user: Doc<"users">,
  projectId: Id<"projects">,
  userIds: Id<"users">[],
  audit: { action: string; describe: (count: number) => string }
): Promise<void> {
  const project = await ctx.db.get("projects", projectId);
  if (!project) throw notFound("Obra não encontrada");
  if (isProjectArchived(project)) {
    throw ruleViolation("Obra arquivada — restaure antes de alterar acessos");
  }

  const before = projectSnapshot(project);
  const valid: Id<"users">[] = [];
  for (const userId of userIds) {
    const candidate = await ctx.db.get("users", userId);
    if (candidate) valid.push(candidate._id);
  }

  await ctx.db.patch("projects", projectId, {
    portalUserIds: valid.length > 0 ? valid : undefined,
    // Mantém legado em sincronia durante a transição.
    clientIds: valid.length > 0 ? valid : undefined,
  });

  const afterDoc = await ctx.db.get("projects", projectId);
  await logAudit(ctx, user, {
    action: audit.action,
    tableName: "projects",
    recordId: projectId,
    entityLabel: project.name,
    details: audit.describe(valid.length),
    changes: diffFields(before, projectSnapshot(afterDoc!), [
      "portalUserIds",
      "clientIds",
    ]),
    snapshotBefore: before,
    snapshotAfter: afterDoc ? projectSnapshot(afterDoc) : undefined,
  });
}

/** Define quais usuários do portal podem ver a obra. */
export async function setProjectPortalUsers(
  ctx: MutationCtx,
  user: Doc<"users">,
  args: { projectId: Id<"projects">; portalUserIds: Id<"users">[] }
): Promise<void> {
  await replacePortalUsers(ctx, user, args.projectId, args.portalUserIds, {
    action: "set_portal_users",
    describe: (count) => `${count} usuário(s)`,
  });
}

/** Variante legada de `setProjectPortalUsers` (audita como `set_clients`). */
export async function setProjectClientsLegacy(
  ctx: MutationCtx,
  user: Doc<"users">,
  args: { projectId: Id<"projects">; clientIds: Id<"users">[] }
): Promise<void> {
  await replacePortalUsers(ctx, user, args.projectId, args.clientIds, {
    action: "set_clients",
    describe: (count) => `${count} cliente(s)`,
  });
}

/** Define quais técnicos podem listar QRs/equipamentos desta obra em campo. */
export async function setProjectTechnicians(
  ctx: MutationCtx,
  user: Doc<"users">,
  args: { projectId: Id<"projects">; technicianIds: Id<"users">[] }
): Promise<void> {
  const project = await ctx.db.get("projects", args.projectId);
  if (!project) throw notFound("Obra não encontrada");
  if (isProjectArchived(project)) {
    throw ruleViolation("Obra arquivada — restaure antes de alterar técnicos");
  }

  const valid: Id<"users">[] = [];
  for (const userId of args.technicianIds) {
    const candidate = await ctx.db.get("users", userId);
    if (!candidate || !candidate.isActive) continue;
    // Aceita técnicos de campo e equipe (técnicos internos também atuam em campo).
    if (hasRole(candidate, "client")) continue;
    valid.push(candidate._id);
  }

  await ctx.db.patch("projects", args.projectId, {
    technicianIds: valid.length > 0 ? valid : undefined,
  });
  await logAudit(ctx, user, {
    action: "set_technicians",
    tableName: "projects",
    recordId: args.projectId,
    entityLabel: project.name,
    details: `${valid.length} técnico(s)`,
  });

  // N7: só quem entrou na lista agora.
  const before = new Set(project.technicianIds ?? []);
  const added = valid.filter((id) => !before.has(id));
  await notify(
    ctx,
    added,
    {
      kind: "N7",
      category: "obras_documentos",
      title: "Nova obra na sua lista",
      body: `Você foi incluído na obra ${project.name}.`,
      target: "obra",
      params: { projectId: args.projectId },
      projectId: args.projectId,
    },
    { actorId: user._id }
  );
}

// --- Arquivamento ---

/** Arquiva a obra (idempotente). `details` diferencia chamadas de compatibilidade. */
export async function archiveProject(
  ctx: MutationCtx,
  user: Doc<"users">,
  projectId: Id<"projects">,
  options: { details?: string } = {}
): Promise<void> {
  const project = await ctx.db.get("projects", projectId);
  if (!project) throw notFound("Obra não encontrada");
  if (isProjectArchived(project)) return;

  const now = Date.now();
  const before = projectSnapshot(project);
  await ctx.db.patch("projects", projectId, {
    status: "archived",
    archivedAt: now,
    archivedByUserId: user._id,
  });

  await logAudit(ctx, user, {
    action: "archive",
    tableName: "projects",
    recordId: projectId,
    entityLabel: project.name,
    ...(options.details !== undefined ? { details: options.details } : {}),
    snapshotBefore: before,
    snapshotAfter: {
      ...before,
      status: "archived",
      archivedAt: now,
    },
  });
}

/** O número da obra arquivada por engano volta a ficar livre para a próxima. */
export async function releaseLegacyNumber(
  ctx: MutationCtx,
  projectId: Id<"projects">
): Promise<void> {
  await ctx.db.patch("projects", projectId, { legacyNumber: undefined });
}

export async function restoreProject(
  ctx: MutationCtx,
  user: Doc<"users">,
  args: RestoreProjectInput
): Promise<void> {
  const project = await ctx.db.get("projects", args.projectId);
  if (!project) throw notFound("Obra não encontrada");
  if (!isProjectArchived(project)) return;

  const before = projectSnapshot(project);
  const nextStatus = args.status ?? "planning";
  await ctx.db.patch("projects", args.projectId, {
    status: nextStatus,
    archivedAt: undefined,
    archivedByUserId: undefined,
  });

  await logAudit(ctx, user, {
    action: "restore",
    tableName: "projects",
    recordId: args.projectId,
    entityLabel: project.name,
    snapshotBefore: before,
    snapshotAfter: {
      ...before,
      status: nextStatus,
      archivedAt: undefined,
    },
  });
}

// --- Manutenção ---

/** Backfill de uso único: gera slug para obras que ainda não têm. */
export async function backfillProjectSlugs(
  ctx: MutationCtx
): Promise<{ updated: number }> {
  const projects = await ctx.db.query("projects").collect();
  let updated = 0;

  for (const project of projects) {
    if (project.slug) continue;
    const slug = await generateUniqueProjectSlug(ctx, project.name, project._id);
    await ctx.db.patch("projects", project._id, { slug });
    updated += 1;
  }

  return { updated };
}
