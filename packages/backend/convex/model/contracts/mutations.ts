import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { logAudit } from "../../lib/audit";
import {
  assertValidContractCounterparty,
  assertValidParentContract,
  resolveContractDirection,
  resolveContractKind,
  type ContractDirection,
  type ContractKind,
} from "./rules";
import {
  deleteContractServiceItems,
  replaceContractServiceItems,
  type ContractServiceItemInput,
} from "./serviceItems";
import { alreadyExists, notFound, ruleViolation } from "../../lib/domainErrors";
import {
  externalRefLabel,
  readExternalRef,
  requireExternalRef,
  type ExternalRef,
  type ExternalRefInput,
} from "../kernel/externalRef";

export type CreateContractInput = ExternalRefInput & {
  title: string;
  direction: ContractDirection;
  kind: ContractKind;
  projectId?: Id<"projects"> | null;
  parentContractId?: Id<"contracts"> | null;
  customerId?: Id<"customers"> | null;
  contractorId?: Id<"contractors"> | null;
  contractNumber?: string;
  retentionPercent?: number;
  /** Parte do valor que é material (teto das compras da obra), em centavos. */
  materialsValueCents?: number;
  /** Parte do valor que é mão de obra, em centavos. */
  laborValueCents?: number;
  notes?: string;
  signedAt?: number;
  serviceItems: ContractServiceItemInput[];
};

export type UpdateContractInput = ExternalRefInput & {
  contractId: Id<"contracts">;
  title?: string;
  direction?: ContractDirection;
  kind?: ContractKind;
  projectId?: Id<"projects"> | null;
  parentContractId?: Id<"contracts"> | null;
  customerId?: Id<"customers"> | null;
  contractorId?: Id<"contractors"> | null;
  contractNumber?: string | null;
  retentionPercent?: number | null;
  materialsValueCents?: number | null;
  laborValueCents?: number | null;
  notes?: string;
  signedAt?: number | null;
  serviceItems?: ContractServiceItemInput[];
};

function normalizeRetentionPercent(value: number): number {
  if (!Number.isFinite(value) || value < 0 || value > 100) {
    throw ruleViolation("A retenção deve ser um percentual entre 0 e 100");
  }
  return value;
}

function normalizeSplitCents(value: number, label: string): number {
  if (!Number.isInteger(value) || value < 0) {
    throw ruleViolation(`${label} deve ser um número inteiro de centavos, zero ou mais`);
  }
  return value;
}

async function findContractByExternalRef(
  ctx: MutationCtx,
  ref: ExternalRef
): Promise<Doc<"contracts"> | null> {
  return await ctx.db
    .query("contracts")
    .withIndex("by_externalSource_and_externalId", (q) =>
      q.eq("externalSource", ref.externalSource).eq("externalId", ref.externalId)
    )
    .unique();
}

/** Um contrato por referência externa: é o que deixa uma carga rodar de novo. */
async function assertExternalRefFree(
  ctx: MutationCtx,
  ref: ExternalRef,
  excludeId?: Id<"contracts">
): Promise<void> {
  const existing = await findContractByExternalRef(ctx, ref);
  if (existing && existing._id !== excludeId) {
    throw alreadyExists(
      `Já existe um contrato com a origem ${externalRefLabel(ref)}: "${existing.title}" (${existing._id})`
    );
  }
}

async function assertReferencedContractEntities(
  ctx: MutationCtx,
  args: {
    projectId?: Id<"projects">;
    customerId?: Id<"customers">;
    contractorId?: Id<"contractors">;
  }
): Promise<void> {
  if (args.projectId) {
    const project = await ctx.db.get("projects", args.projectId);
    if (!project) throw notFound("Obra não encontrada");
  }
  if (args.customerId) {
    const customer = await ctx.db.get("customers", args.customerId);
    if (!customer || customer.archivedAt) {
      throw notFound("Cliente não encontrado ou arquivado");
    }
  }
  if (args.contractorId) {
    const contractor = await ctx.db.get("contractors", args.contractorId);
    if (!contractor || contractor.archivedAt) {
      throw notFound("Empreiteiro não encontrado ou arquivado");
    }
  }
}

export async function createContract(
  ctx: MutationCtx,
  user: Doc<"users">,
  args: CreateContractInput
): Promise<Id<"contracts">> {
  const title = args.title.trim();
  if (!title) throw ruleViolation("Informe o título do contrato");

  const projectId = args.projectId ?? undefined;
  const customerId = args.customerId ?? undefined;
  const contractorId = args.contractorId ?? undefined;
  const parentContractId = args.parentContractId ?? undefined;

  assertValidContractCounterparty({
    direction: args.direction,
    customerId,
    contractorId,
  });
  await assertValidParentContract(ctx, {
    kind: args.kind,
    parentContractId,
    projectId,
    direction: args.direction,
  });
  await assertReferencedContractEntities(ctx, {
    projectId,
    customerId,
    contractorId,
  });
  const externalRef = readExternalRef(args);
  if (externalRef) await assertExternalRefFree(ctx, externalRef);

  const now = Date.now();
  const contractId = await ctx.db.insert("contracts", {
    projectId,
    direction: args.direction,
    kind: args.kind,
    parentContractId,
    customerId,
    contractorId,
    title,
    contractNumber: args.contractNumber?.trim() || undefined,
    valueCents: 0,
    retentionPercent:
      args.retentionPercent === undefined
        ? undefined
        : normalizeRetentionPercent(args.retentionPercent),
    materialsValueCents:
      args.materialsValueCents === undefined
        ? undefined
        : normalizeSplitCents(args.materialsValueCents, "O valor de material"),
    laborValueCents:
      args.laborValueCents === undefined
        ? undefined
        : normalizeSplitCents(args.laborValueCents, "O valor de mão de obra"),
    notes: args.notes?.trim() || undefined,
    signedAt: args.signedAt,
    ...externalRef,
    createdAt: now,
    updatedAt: now,
    createdByUserId: user._id,
    updatedByUserId: user._id,
  });

  const valueCents = await replaceContractServiceItems(
    ctx,
    contractId,
    args.serviceItems
  );
  await ctx.db.patch("contracts", contractId, { valueCents });
  await logAudit(ctx, user, {
    action: "create",
    tableName: "contracts",
    recordId: contractId,
    details: `Contrato "${title}" (${args.direction}, ${args.kind}) criado`,
    source: externalRef ? externalRefLabel(externalRef) : undefined,
  });

  return contractId;
}

export async function updateContract(
  ctx: MutationCtx,
  user: Doc<"users">,
  args: UpdateContractInput
): Promise<void> {
  const contract = await ctx.db.get("contracts", args.contractId);
  if (!contract) throw notFound("Contrato não encontrado");

  const direction = args.direction ?? resolveContractDirection(contract);
  const kind = args.kind ?? resolveContractKind(contract);
  const projectId =
    args.projectId !== undefined
      ? (args.projectId ?? undefined)
      : contract.projectId;
  const customerId =
    args.customerId !== undefined
      ? (args.customerId ?? undefined)
      : contract.customerId;
  const contractorId =
    args.contractorId !== undefined
      ? (args.contractorId ?? undefined)
      : contract.contractorId;
  const parentContractId =
    args.parentContractId !== undefined
      ? (args.parentContractId ?? undefined)
      : contract.parentContractId;

  assertValidContractCounterparty({
    direction,
    customerId,
    contractorId,
  });
  await assertValidParentContract(ctx, {
    kind,
    parentContractId,
    projectId,
    direction,
    excludeId: args.contractId,
  });
  await assertReferencedContractEntities(ctx, {
    projectId,
    customerId,
    contractorId,
  });

  // As medições guardam a obra do contrato: tirá-lo dela (ou da venda ao
  // cliente) as deixaria fora das telas das duas obras.
  const remainsMeasurementEligible =
    direction === "client_sale" && projectId !== undefined;
  const changesProject = projectId !== contract.projectId;
  if (!remainsMeasurementEligible || changesProject) {
    const measurement = await ctx.db
      .query("medicoes")
      .withIndex("by_contract", (q) => q.eq("contractId", args.contractId))
      .first();
    if (measurement) {
      throw ruleViolation(
        remainsMeasurementEligible
          ? "Contrato possui medições nesta obra — exclua as medições antes de movê-lo para outra obra"
          : "Contrato possui medições — mantenha-o como venda ao cliente vinculado à obra"
      );
    }
  }

  const patch: Partial<Doc<"contracts">> = {
    direction,
    kind,
    projectId,
    parentContractId,
    customerId,
    contractorId,
    updatedAt: Date.now(),
    updatedByUserId: user._id,
  };
  if (args.title !== undefined) {
    const title = args.title.trim();
    if (!title) throw ruleViolation("Informe o título do contrato");
    patch.title = title;
  }
  if (args.contractNumber !== undefined) {
    patch.contractNumber = args.contractNumber?.trim() || undefined;
  }
  if (args.retentionPercent !== undefined) {
    patch.retentionPercent =
      args.retentionPercent === null
        ? undefined
        : normalizeRetentionPercent(args.retentionPercent);
  }
  if (args.materialsValueCents !== undefined) {
    patch.materialsValueCents =
      args.materialsValueCents === null
        ? undefined
        : normalizeSplitCents(args.materialsValueCents, "O valor de material");
  }
  if (args.laborValueCents !== undefined) {
    patch.laborValueCents =
      args.laborValueCents === null
        ? undefined
        : normalizeSplitCents(args.laborValueCents, "O valor de mão de obra");
  }
  if (args.notes !== undefined) patch.notes = args.notes.trim() || undefined;
  if (args.signedAt !== undefined) patch.signedAt = args.signedAt ?? undefined;
  // Informar a referência num contrato já lançado é como uma automação passa
  // a reconhecê-lo; ela nunca é apagada por `update`.
  const externalRef = readExternalRef(args);
  if (externalRef) {
    await assertExternalRefFree(ctx, externalRef, args.contractId);
    Object.assign(patch, externalRef);
  }
  if (args.serviceItems !== undefined) {
    patch.valueCents = await replaceContractServiceItems(
      ctx,
      args.contractId,
      args.serviceItems
    );
  }

  await ctx.db.patch("contracts", args.contractId, patch);
  await logAudit(ctx, user, {
    action: "update",
    tableName: "contracts",
    recordId: args.contractId,
    source: externalRef ? externalRefLabel(externalRef) : undefined,
  });
}

export async function deleteContractById(
  ctx: MutationCtx,
  user: Doc<"users">,
  contractId: Id<"contracts">
): Promise<void> {
  const contract = await ctx.db.get("contracts", contractId);
  if (!contract) throw notFound("Contrato não encontrado");

  const measurement = await ctx.db
    .query("medicoes")
    .withIndex("by_contract", (q) => q.eq("contractId", contractId))
    .first();
  if (measurement) {
    throw ruleViolation(
      "Não é possível excluir: o contrato possui medições. Exclua as medições primeiro."
    );
  }

  const childContract = await ctx.db
    .query("contracts")
    .withIndex("by_parent", (q) => q.eq("parentContractId", contractId))
    .first();
  if (childContract) {
    throw ruleViolation(
      "Não é possível excluir: existem aditivos vinculados a este contrato"
    );
  }

  await deleteContractServiceItems(ctx, contractId);
  await ctx.db.delete("contracts", contractId);
  await logAudit(ctx, user, {
    action: "delete",
    tableName: "contracts",
    recordId: contractId,
    details: `Contrato "${contract.title}" excluído`,
  });
}

/**
 * Cria o contrato com esta referência externa ou, se ele já existe, aplica os
 * mesmos campos como edição. Chamar duas vezes com os mesmos dados deixa um
 * contrato só.
 */
export async function upsertContract(
  ctx: MutationCtx,
  user: Doc<"users">,
  args: CreateContractInput
): Promise<{ contractId: Id<"contracts">; created: boolean }> {
  const existing = await findContractByExternalRef(ctx, requireExternalRef(args));
  if (!existing) {
    return { contractId: await createContract(ctx, user, args), created: true };
  }
  await updateContract(ctx, user, { ...args, contractId: existing._id });
  return { contractId: existing._id, created: false };
}
