import { v } from "convex/values";
import { packable, packedArg, packedOr } from "./lib/packedResult";
import {
  contratosMutation,
  contratosQuery,
  medicoesQuery,
} from "./lib/rbac";
import { contractDirection, contractKind } from "./schema/contracts";
import {
  createContract,
  deleteContractById,
  updateContract,
  upsertContract,
} from "./model/contracts/mutations";
import {
  externalRefArgs,
  requiredExternalRefArgs,
} from "./model/kernel/externalRef";
import {
  getContractBillingOverview,
  getContractById,
  listBaseContractOptions,
  listContracts,
  listContractsForMeasurements,
  listUnassignedContractOptions,
} from "./model/contracts/queries";
import {
  baseContractOptionValidator,
  contractBillingOverviewValidator,
  contractDetailValidator,
  contractListItemValidator,
  contractMeasurementSummaryValidator,
  contractServiceItemInputValidator,
  unassignedContractOptionValidator,
} from "./model/contracts/validators";

export const list = contratosQuery({
  args: {
    projectId: v.optional(v.id("projects")),
    direction: v.optional(contractDirection),
    search: v.optional(v.string()),
    ...packedArg,
  },
  returns: packable(v.array(contractListItemValidator)),
  handler: async (ctx, { packed, ...args }) => {
    return packedOr(packed, await listContracts(ctx, args));
  },
});

export const get = contratosQuery({
  args: { contractId: v.id("contracts") },
  returns: v.union(contractDetailValidator, v.null()),
  handler: async (ctx, args) => {
    return await getContractById(ctx, args.contractId);
  },
});

export const listBaseOptions = contratosQuery({
  args: {
    direction: contractDirection,
    projectId: v.optional(v.union(v.id("projects"), v.null())),
    excludeContractId: v.optional(v.id("contracts")),
  },
  returns: v.array(baseContractOptionValidator),
  handler: async (ctx, args) => {
    return await listBaseContractOptions(ctx, args);
  },
});

export const listUnassignedOptions = contratosQuery({
  args: {},
  returns: v.array(unassignedContractOptionValidator),
  handler: async (ctx) => {
    return await listUnassignedContractOptions(ctx);
  },
});

export const listForMedicoes = medicoesQuery({
  args: { projectId: v.id("projects") },
  returns: v.array(contractMeasurementSummaryValidator),
  handler: async (ctx, args) => {
    return await listContractsForMeasurements(ctx, args.projectId);
  },
});

const contractFieldArgs = {
  title: v.string(),
  direction: contractDirection,
  kind: contractKind,
  projectId: v.optional(v.union(v.id("projects"), v.null())),
  parentContractId: v.optional(v.union(v.id("contracts"), v.null())),
  customerId: v.optional(v.union(v.id("customers"), v.null())),
  contractorId: v.optional(v.union(v.id("contractors"), v.null())),
  /** Número do contrato no documento assinado (ex.: "397/26"). */
  contractNumber: v.optional(v.string()),
  /** Retenção contratual em % de cada medição (0 a 100). */
  retentionPercent: v.optional(v.number()),
  /** Parte do valor que é material (teto das compras da obra), em centavos. */
  materialsValueCents: v.optional(v.number()),
  /** Parte do valor que é mão de obra, em centavos. */
  laborValueCents: v.optional(v.number()),
  notes: v.optional(v.string()),
  signedAt: v.optional(v.number()),
  serviceItems: v.array(contractServiceItemInputValidator),
};

export const create = contratosMutation({
  args: { ...contractFieldArgs, ...externalRefArgs },
  returns: v.id("contracts"),
  handler: async (ctx, args) => {
    return await createContract(ctx, ctx.user, args);
  },
});

/**
 * Cria ou atualiza o contrato desta referência externa (`externalSource` +
 * `externalId`, ex.: "PRC" + "26.37475APRC"). Para automações: repetir a
 * chamada não duplica o contrato. Informe `materialsValueCents` e
 * `laborValueCents` da proposta: o de material é o teto das compras da obra
 * (`purchaseOrders:projectSummary`).
 */
export const upsert = contratosMutation({
  args: { ...contractFieldArgs, ...requiredExternalRefArgs },
  returns: v.object({ contractId: v.id("contracts"), created: v.boolean() }),
  handler: async (ctx, args) => {
    return await upsertContract(ctx, ctx.user, args);
  },
});

export const update = contratosMutation({
  args: {
    contractId: v.id("contracts"),
    title: v.optional(v.string()),
    direction: v.optional(contractDirection),
    kind: v.optional(contractKind),
    projectId: v.optional(v.union(v.id("projects"), v.null())),
    parentContractId: v.optional(v.union(v.id("contracts"), v.null())),
    customerId: v.optional(v.union(v.id("customers"), v.null())),
    contractorId: v.optional(v.union(v.id("contractors"), v.null())),
    contractNumber: v.optional(v.union(v.string(), v.null())),
    retentionPercent: v.optional(v.union(v.number(), v.null())),
    materialsValueCents: v.optional(v.union(v.number(), v.null())),
    laborValueCents: v.optional(v.union(v.number(), v.null())),
    notes: v.optional(v.string()),
    signedAt: v.optional(v.union(v.number(), v.null())),
    serviceItems: v.optional(v.array(contractServiceItemInputValidator)),
    ...externalRefArgs,
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    await updateContract(ctx, ctx.user, args);
    return null;
  },
});

export const remove = contratosMutation({
  args: { contractId: v.id("contracts") },
  returns: v.null(),
  handler: async (ctx, args) => {
    await deleteContractById(ctx, ctx.user, args.contractId);
    return null;
  },
});

export const getBillingOverview = contratosQuery({
  args: {},
  returns: v.array(contractBillingOverviewValidator),
  handler: async (ctx) => {
    return await getContractBillingOverview(ctx);
  },
});
