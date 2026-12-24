import { capitalizeFirst } from "@rlpapp/shared/usernames";
import type { PaginationOptions } from "convex/server";
import { v } from "convex/values";
import { internalMutation, internalQuery, type QueryCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import { adminMutation, adminQuery } from "./lib/rbac";
import { findOrCreateSystemInProject } from "./model/engineering/systems";
import { findOrCreateCustomerByName } from "./model/contracts/customers";
import { getLegacyClientLabel, getPortalUserIds } from "./model/engineering/projects";

import type { Id } from "./_generated/dataModel";
import { planSeedLaborPrices } from "./model/procurement/seedLaborPrices";
import { rolesFromLegacy } from "@rlpapp/shared/auth/permissions";
import { normalizeText } from "./model/kernel/text";
import {
  migrateQuoteProposalsToPurchaseOrders as migrateQuoteProposalsToOrders,
  migrationItemValidator,
} from "./model/procurement/purchaseOrderMigration";
import { components } from "./_generated/api";
import { mutatePonto } from "./model/hr/ponto";
import { medicaoRecords } from "./model/contracts/medicaoRecord";
import { slotDisagreesWithEquipment } from "./model/engineering/equipmentSlots";
import { employeeRecords } from "./model/hr/employeeRecord";
import { materialRecords } from "./model/procurement/materialRecord";
import { priceEventRecords } from "./model/procurement/priceEventRecord";

/**
 * Backfill idempotente: cria, para cada obra que ainda não tem torres, uma
 * "Torre Única" e popula a tabela `floors` a partir do array legado
 * `projects.floors[]`. Também converte os apartamentos (projectUnits) existentes
 * em `environments` dentro do andar correspondente e atualiza os
 * projectEquipment com os IDs da nova hierarquia.
 *
 * Seguro de rodar múltiplas vezes: pula obras que já possuem torres.
 */
export const backfillTowersAndFloors = adminMutation({
  args: {
    // Se informado, migra apenas esta obra; senão, migra todas pendentes.
    projectId: v.optional(v.id("projects")),
  },
  returns: v.object({
    projectsMigrated: v.number(),
    towersCreated: v.number(),
    floorsCreated: v.number(),
    environmentsCreated: v.number(),
    equipmentLinked: v.number(),
  }),
  handler: async (ctx, args) => {
    const project = args.projectId
      ? await ctx.db.get("projects", args.projectId)
      : null;
    const projects = args.projectId
      ? project
        ? [project]
        : []
      : await ctx.db.query("projects").collect();

    let projectsMigrated = 0;
    let towersCreated = 0;
    let floorsCreated = 0;
    let environmentsCreated = 0;
    let equipmentLinked = 0;

    for (const proj of projects) {
      // Idempotência: pula obras que já têm torres.
      const existingTower = await ctx.db
        .query("towers")
        .withIndex("by_project", (q) => q.eq("projectId", proj._id))
        .first();
      if (existingTower) continue;

      const towerId = await ctx.db.insert("towers", {
        projectId: proj._id,
        name: "Torre Única",
        order: 0,
        createdAt: Date.now(),
      });
      towersCreated++;

      // Cria os andares a partir do array legado.
      const floorIdByNumber = new Map<number, Id<"floors">>();
      for (const floor of proj.floors) {
        const floorId = await ctx.db.insert("floors", {
          towerId,
          projectId: proj._id,
          number: floor.number,
          label: floor.label,
          createdAt: Date.now(),
        });
        floorIdByNumber.set(floor.number, floorId);
        floorsCreated++;
      }

      // Converte apartamentos (projectUnits) em ambientes (environments).
      const units = await ctx.db
        .query("projectUnits")
        .withIndex("by_project", (q) => q.eq("projectId", proj._id))
        .collect();

      for (const unit of units) {
        let floorId = floorIdByNumber.get(unit.floor);
        // Se o apartamento referencia um andar inexistente, cria-o.
        if (!floorId) {
          floorId = await ctx.db.insert("floors", {
            towerId,
            projectId: proj._id,
            number: unit.floor,
            label: unit.floor === 0 ? "Térreo" : `${unit.floor}º Andar`,
            createdAt: Date.now(),
          });
          floorIdByNumber.set(unit.floor, floorId);
          floorsCreated++;
        }

        const envId = await ctx.db.insert("environments", {
          floorId,
          towerId,
          projectId: proj._id,
          name: unit.label,
          type: unit.type,
          order: unit.final,
          createdAt: Date.now(),
        });
        environmentsCreated++;

        // Vincula os equipamentos do apartamento ao novo ambiente/andar/torre.
        const items = await ctx.db
          .query("projectEquipment")
          .withIndex("by_unit", (q) => q.eq("unitId", unit._id))
          .collect();
        for (const item of items) {
          await ctx.db.patch("projectEquipment", item._id, {
            environmentId: envId,
            towerId,
            floorId,
          });
          equipmentLinked++;
        }
      }

      projectsMigrated++;
    }

    return {
      projectsMigrated,
      towersCreated,
      floorsCreated,
      environmentsCreated,
      equipmentLinked,
    };
  },
});

/**
 * Backfill idempotente: cria registros na tabela `systems` a partir dos nomes
 * de sistema (strings distintas) dos equipamentos da hierarquia nova (itens
 * com `environmentId`) e vincula `projectEquipment.systemId`.
 *
 * Escopado por obra: obras diferentes com o mesmo nome de sistema (ex:
 * "VRF 1") recebem registros separados. Seguro de rodar múltiplas vezes:
 * pula itens que já possuem `systemId`.
 *
 * Rodar com: npx convex run migrations:backfillSystemsFromEquipmentStrings
 */
export const backfillSystemsFromEquipmentStrings = internalMutation({
  args: {
    // Se informado, migra apenas esta obra; senão, migra todas.
    projectId: v.optional(v.id("projects")),
  },
  returns: v.object({
    systemsCreated: v.number(),
    equipmentLinked: v.number(),
  }),
  handler: async (ctx, args) => {
    const project = args.projectId
      ? await ctx.db.get("projects", args.projectId)
      : null;
    const projects = args.projectId
      ? project
        ? [project]
        : []
      : await ctx.db.query("projects").collect();

    let systemsCreated = 0;
    let equipmentLinked = 0;

    for (const proj of projects) {
      const items = await ctx.db
        .query("projectEquipment")
        .withIndex("by_project", (q) => q.eq("projectId", proj._id))
        .collect();

      // Cache por nome normalizado para evitar leituras repetidas.
      const systemIdByName = new Map<string, Id<"systems">>();

      for (const item of items) {
        // Apenas itens da hierarquia nova e ainda sem sistema vinculado.
        if (!item.environmentId || item.systemId) continue;

        const key = (item.system.trim() || "Split").toLowerCase();
        let systemId = systemIdByName.get(key);
        if (!systemId) {
          const before = await ctx.db
            .query("systems")
            .withIndex("by_project", (q) => q.eq("projectId", proj._id))
            .collect();
          const result = await findOrCreateSystemInProject(
            ctx,
            proj._id,
            item.system
          );
          systemId = result.systemId;
          systemIdByName.set(key, systemId);
          if (!before.some((s) => s._id === systemId)) systemsCreated++;
        }

        await ctx.db.patch("projectEquipment", item._id, { systemId });
        equipmentLinked++;
      }
    }

    return { systemsCreated, equipmentLinked };
  },
});

/**
 * Backfill idempotente: cria registros em `customers` a partir de `projects.client`
 * (texto livre) e copia `clientIds` → `portalUserIds`. Não apaga campos legados.
 *
 * Rodar com: npx convex run migrations:backfillCustomersFromProjects
 */
export const backfillCustomersFromProjects = adminMutation({
  args: {
    projectId: v.optional(v.id("projects")),
    dryRun: v.optional(v.boolean()),
  },
  returns: v.object({
    projectsScanned: v.number(),
    customersCreated: v.number(),
    projectsLinked: v.number(),
    portalUsersCopied: v.number(),
    skipped: v.number(),
  }),
  handler: async (ctx, args) => {
    const dryRun = args.dryRun ?? false;
    const project = args.projectId
      ? await ctx.db.get("projects", args.projectId)
      : null;
    const projects = args.projectId
      ? project
        ? [project]
        : []
      : await ctx.db.query("projects").collect();

    let projectsScanned = 0;
    let customersCreated = 0;
    let projectsLinked = 0;
    let portalUsersCopied = 0;
    let skipped = 0;

    const customerIdByName = new Map<string, Id<"customers">>();

    for (const proj of projects) {
      projectsScanned++;
      const legacyLabel = getLegacyClientLabel(proj);
      const legacyPortalIds = proj.clientIds ?? [];
      const needsCustomer = !proj.customerId && legacyLabel;
      const needsPortalCopy =
        !proj.portalUserIds && legacyPortalIds.length > 0;

      if (!needsCustomer && !needsPortalCopy) {
        skipped++;
        continue;
      }

      const patch: {
        customerId?: Id<"customers">;
        portalUserIds?: Id<"users">[];
      } = {};

      if (needsCustomer && legacyLabel) {
        const key = normalizeText(legacyLabel);
        let customerId = customerIdByName.get(key);
        if (!customerId) {
          const existing = await ctx.db
            .query("customers")
            .withIndex("by_name_normalized", (q) =>
              q.eq("nameNormalized", key)
            )
            .first();
          if (existing) {
            customerId = existing._id;
          } else if (dryRun) {
            customersCreated++;
          } else {
            const result = await findOrCreateCustomerByName(ctx, {
              name: legacyLabel,
              createdByUserId: ctx.user._id,
            });
            customerId = result.customerId;
            if (result.created) customersCreated++;
          }
          if (customerId) customerIdByName.set(key, customerId);
        }
        if (customerId) {
          patch.customerId = customerId;
          projectsLinked++;
        }
      }

      if (needsPortalCopy) {
        patch.portalUserIds = legacyPortalIds;
        portalUsersCopied++;
      }

      if (!dryRun && Object.keys(patch).length > 0) {
        await ctx.db.patch("projects", proj._id, patch);
      }
    }

    return {
      projectsScanned,
      customersCreated,
      projectsLinked,
      portalUsersCopied,
      skipped,
    };
  },
});

/** Relatório de projetos ainda sem customerId apesar de ter rótulo legado. */
export const verifyCustomerMigration = adminQuery({
  args: {},
  returns: v.object({
    unmigratedProjects: v.number(),
    duplicateCustomerNames: v.number(),
    invalidPortalUserRefs: v.number(),
    samples: v.array(
      v.object({
        projectId: v.id("projects"),
        projectName: v.string(),
        legacyClient: v.union(v.string(), v.null()),
      })
    ),
  }),
  handler: async (ctx) => {
    const projects = await ctx.db.query("projects").collect();
    const unmigrated = projects.filter(
      (p) => !p.customerId && getLegacyClientLabel(p)
    );

    const nameCounts = new Map<string, number>();
    for (const customer of await ctx.db.query("customers").collect()) {
      nameCounts.set(
        customer.nameNormalized,
        (nameCounts.get(customer.nameNormalized) ?? 0) + 1
      );
    }
    const duplicateCustomerNames = [...nameCounts.values()].filter(
      (n) => n > 1
    ).length;

    let invalidPortalUserRefs = 0;
    for (const project of projects) {
      for (const userId of getPortalUserIds(project)) {
        const user = await ctx.db.get("users", userId);
        if (!user || !user.isActive) invalidPortalUserRefs++;
      }
    }

    return {
      unmigratedProjects: unmigrated.length,
      duplicateCustomerNames,
      invalidPortalUserRefs,
      samples: unmigrated.slice(0, 10).map((p) => ({
        projectId: p._id,
        projectName: p.name,
        legacyClient: getLegacyClientLabel(p) ?? null,
      })),
    };
  },
});

/**
 * Marca contatos legados como ativos. Idempotente e seguro para executar após
 * publicar o schema ampliado.
 */
export const backfillCustomerContactsActive = adminMutation({
  args: {
    dryRun: v.optional(v.boolean()),
    cursor: v.optional(v.union(v.string(), v.null())),
    batchSize: v.optional(v.number()),
  },
  returns: v.object({
    scanned: v.number(),
    updated: v.number(),
    continueCursor: v.string(),
    isDone: v.boolean(),
    continuationScheduled: v.boolean(),
  }),
  handler: async (ctx, args) => {
    const batchSize = Math.max(1, Math.min(100, Math.floor(args.batchSize ?? 50)));
    const contactsPage = await ctx.db.query("customerContacts").paginate({
      cursor: args.cursor ?? null,
      numItems: batchSize,
    });
    let updated = 0;
    for (const contact of contactsPage.page) {
      if (contact.active !== undefined) continue;
      updated += 1;
      if (!args.dryRun) {
        await ctx.db.patch("customerContacts", contact._id, { active: true });
      }
    }
    const continuationScheduled = !args.dryRun && !contactsPage.isDone;
    if (continuationScheduled) {
      await ctx.scheduler.runAfter(
        0,
        internal.migrations.backfillCustomerContactsActiveBatch,
        {
          cursor: contactsPage.continueCursor,
          batchSize,
        }
      );
    }
    return {
      scanned: contactsPage.page.length,
      updated,
      continueCursor: contactsPage.continueCursor,
      isDone: contactsPage.isDone,
      continuationScheduled,
    };
  },
});

export const backfillCustomerContactsActiveBatch = internalMutation({
  args: {
    cursor: v.string(),
    batchSize: v.number(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const contactsPage = await ctx.db.query("customerContacts").paginate({
      cursor: args.cursor,
      numItems: args.batchSize,
    });
    for (const contact of contactsPage.page) {
      if (contact.active === undefined) {
        await ctx.db.patch("customerContacts", contact._id, { active: true });
      }
    }
    if (!contactsPage.isDone) {
      await ctx.scheduler.runAfter(
        0,
        internal.migrations.backfillCustomerContactsActiveBatch,
        {
          cursor: contactsPage.continueCursor,
          batchSize: args.batchSize,
        }
      );
    }
    return null;
  },
});

/**
 * Audita uma página limitada de vínculos e números manuais. Repita com
 * `continueCursor` até `isDone` para verificar todo o conjunto sem ultrapassar
 * os limites de leitura de uma única transação.
 */
export const verifyProjectCustomerAndNumbersPage = adminQuery({
  args: {
    cursor: v.optional(v.union(v.string(), v.null())),
    batchSize: v.optional(v.number()),
  },
  returns: v.object({
    projectsScanned: v.number(),
    missingCustomer: v.number(),
    missingLegacyNumber: v.number(),
    continueCursor: v.string(),
    isDone: v.boolean(),
    duplicateLegacyNumbers: v.array(
      v.object({
        legacyNumber: v.number(),
        projectIds: v.array(v.id("projects")),
        truncated: v.boolean(),
      })
    ),
    samples: v.array(
      v.object({
        projectId: v.id("projects"),
        projectName: v.string(),
        missingCustomer: v.boolean(),
        missingLegacyNumber: v.boolean(),
      })
    ),
  }),
  handler: async (ctx, args) => {
    const batchSize = Math.max(1, Math.min(100, Math.floor(args.batchSize ?? 50)));
    const projectsPage = await ctx.db.query("projects").paginate({
      cursor: args.cursor ?? null,
      numItems: batchSize,
    });
    const duplicateIdsByNumber = new Map<number, Id<"projects">[]>();
    const truncatedNumbers = new Set<number>();
    for (const project of projectsPage.page) {
      if (
        project.legacyNumber !== undefined &&
        !duplicateIdsByNumber.has(project.legacyNumber)
      ) {
        const matches = await ctx.db
          .query("projects")
          .withIndex("by_legacy_number", (q) =>
            q.eq("legacyNumber", project.legacyNumber)
          )
          .take(101);
        if (matches.length > 1) {
          duplicateIdsByNumber.set(
            project.legacyNumber,
            matches.slice(0, 100).map((match) => match._id)
          );
          if (matches.length > 100) {
            truncatedNumbers.add(project.legacyNumber);
          }
        }
      }
    }
    const duplicateLegacyNumbers = [...duplicateIdsByNumber.entries()].map(
      ([legacyNumber, projectIds]) => ({
        legacyNumber,
        projectIds,
        truncated: truncatedNumbers.has(legacyNumber),
      })
    );
    const incomplete = projectsPage.page.filter(
      (project) =>
        project.customerId === undefined || project.legacyNumber === undefined
    );

    return {
      projectsScanned: projectsPage.page.length,
      missingCustomer: projectsPage.page.filter(
        (project) => project.customerId === undefined
      ).length,
      missingLegacyNumber: projectsPage.page.filter(
        (project) => project.legacyNumber === undefined
      ).length,
      continueCursor: projectsPage.continueCursor,
      isDone: projectsPage.isDone,
      duplicateLegacyNumbers,
      samples: incomplete.slice(0, 20).map((project) => ({
        projectId: project._id,
        projectName: project.name,
        missingCustomer: project.customerId === undefined,
        missingLegacyNumber: project.legacyNumber === undefined,
      })),
    };
  },
});

/**
 * Backfill de contratos legados para o modelo unificado:
 * - direction = client_sale
 * - customerId da obra (quando existir)
 * - kind = base para o mais antigo da obra; addendum para os demais
 * - um item de serviço com o valor total do contrato
 *
 * Idempotente: pula contratos que já possuem direction e itens de serviço.
 */
export const backfillUnifiedContracts = adminMutation({
  args: {
    cursor: v.optional(v.union(v.string(), v.null())),
    batchSize: v.optional(v.number()),
  },
  returns: v.object({
    scanned: v.number(),
    updated: v.number(),
    serviceItemsCreated: v.number(),
    missingCustomer: v.number(),
    continueCursor: v.string(),
    isDone: v.boolean(),
  }),
  handler: async (ctx, args) => {
    const batchSize = Math.max(
      1,
      Math.min(100, Math.floor(args.batchSize ?? 50))
    );
    const page = await ctx.db.query("contracts").paginate({
      cursor: args.cursor ?? null,
      numItems: batchSize,
    });

    let updated = 0;
    let serviceItemsCreated = 0;
    let missingCustomer = 0;

    // Classifica base/aditivo por obra usando todos os contratos da obra
    // (não só a página), para manter ordenação estável.
    const kindByContractId = new Map<Id<"contracts">, "base" | "addendum">();
    const parentByContractId = new Map<Id<"contracts">, Id<"contracts">>();
    const projectIds = new Set<Id<"projects">>();
    for (const contract of page.page) {
      if (contract.projectId) projectIds.add(contract.projectId);
    }
    for (const projectId of projectIds) {
      const projectContracts = await ctx.db
        .query("contracts")
        .withIndex("by_project", (q) => q.eq("projectId", projectId))
        .collect();
      const byDirection = new Map<string, typeof projectContracts>();
      for (const contract of projectContracts) {
        const direction = contract.direction ?? "client_sale";
        const group = byDirection.get(direction) ?? [];
        group.push(contract);
        byDirection.set(direction, group);
      }
      for (const directionContracts of byDirection.values()) {
        directionContracts.sort((a, b) => a.createdAt - b.createdAt);
        const base = directionContracts[0];
        if (!base) continue;
        kindByContractId.set(base._id, "base");
        for (let i = 1; i < directionContracts.length; i++) {
          const addendum = directionContracts[i]!;
          kindByContractId.set(addendum._id, "addendum");
          parentByContractId.set(addendum._id, base._id);
        }
      }
    }

    const now = Date.now();
    for (const contract of page.page) {
      const existingItems = await ctx.db
        .query("contractServiceItems")
        .withIndex("by_contract", (q) => q.eq("contractId", contract._id))
        .take(1);

      const direction = contract.direction ?? "client_sale";
      const kind =
        kindByContractId.get(contract._id) ?? (contract.kind ?? "base");
      const parentContractId =
        kind === "addendum"
          ? (parentByContractId.get(contract._id) ??
            contract.parentContractId)
          : undefined;
      const needsMeta =
        contract.direction === undefined ||
        contract.kind === undefined ||
        (contract.projectId !== undefined &&
          contract.customerId === undefined &&
          direction === "client_sale") ||
        (contract.projectId !== undefined &&
          (kind !== contract.kind ||
            parentContractId !== contract.parentContractId));

      let customerId = contract.customerId;
      if (
        contract.projectId &&
        !customerId &&
        direction === "client_sale"
      ) {
        const project = await ctx.db.get("projects", contract.projectId);
        customerId = project?.customerId;
        if (!customerId) missingCustomer++;
      }

      if (needsMeta) {
        const patch: {
          direction: typeof direction;
          kind: typeof kind;
          parentContractId?: Id<"contracts">;
          customerId?: Id<"customers">;
          updatedAt: number;
        } = {
          direction,
          kind,
          parentContractId,
          updatedAt: now,
        };
        if (direction === "client_sale") {
          patch.customerId = customerId;
        }
        await ctx.db.patch("contracts", contract._id, patch);
        updated++;
      }

      if (existingItems.length === 0 && contract.valueCents > 0) {
        await ctx.db.insert("contractServiceItems", {
          contractId: contract._id,
          description: "Serviços do contrato",
          valueCents: contract.valueCents,
          order: 0,
          createdAt: now,
        });
        serviceItemsCreated++;
      }
    }

    return {
      scanned: page.page.length,
      updated,
      serviceItemsCreated,
      missingCustomer,
      continueCursor: page.continueCursor,
      isDone: page.isDone,
    };
  },
});

export const verifyUnifiedContractsPage = adminQuery({
  args: {
    cursor: v.optional(v.union(v.string(), v.null())),
    batchSize: v.optional(v.number()),
  },
  returns: v.object({
    scanned: v.number(),
    missingDirection: v.number(),
    missingServiceItems: v.number(),
    missingCustomerOnClientSale: v.number(),
    continueCursor: v.string(),
    isDone: v.boolean(),
    samples: v.array(
      v.object({
        contractId: v.id("contracts"),
        title: v.string(),
        missingDirection: v.boolean(),
        missingServiceItems: v.boolean(),
        missingCustomerOnClientSale: v.boolean(),
      })
    ),
  }),
  handler: async (ctx, args) => {
    const batchSize = Math.max(
      1,
      Math.min(100, Math.floor(args.batchSize ?? 50))
    );
    const page = await ctx.db.query("contracts").paginate({
      cursor: args.cursor ?? null,
      numItems: batchSize,
    });

    let missingDirection = 0;
    let missingServiceItems = 0;
    let missingCustomerOnClientSale = 0;
    const samples: Array<{
      contractId: Id<"contracts">;
      title: string;
      missingDirection: boolean;
      missingServiceItems: boolean;
      missingCustomerOnClientSale: boolean;
    }> = [];

    for (const contract of page.page) {
      const noDirection = contract.direction === undefined;
      const items = await ctx.db
        .query("contractServiceItems")
        .withIndex("by_contract", (q) => q.eq("contractId", contract._id))
        .take(1);
      const noItems = items.length === 0;
      const isClientSale =
        contract.direction === undefined ||
        contract.direction === "client_sale";
      const noCustomer = isClientSale && !contract.customerId;

      if (noDirection) missingDirection++;
      if (noItems) missingServiceItems++;
      if (noCustomer) missingCustomerOnClientSale++;

      if ((noDirection || noItems || noCustomer) && samples.length < 20) {
        samples.push({
          contractId: contract._id,
          title: contract.title,
          missingDirection: noDirection,
          missingServiceItems: noItems,
          missingCustomerOnClientSale: noCustomer,
        });
      }
    }

    return {
      scanned: page.page.length,
      missingDirection,
      missingServiceItems,
      missingCustomerOnClientSale,
      continueCursor: page.continueCursor,
      isDone: page.isDone,
      samples,
    };
  },
});

/**
 * Converte fornecedores do cadastro antigo (`isActive`, contato embutido)
 * para o catálogo novo (`active`, `createdAt`, `supplierContacts`).
 *
 * Rodar com: npx convex run migrations:backfillSuppliersCatalog
 */
type LegacySupplier = {
  _id: Id<"suppliers">;
  _creationTime: number;
  name: string;
  notes?: string;
  active?: boolean;
  createdAt?: number;
  isActive?: boolean;
  address?: string;
  contactName?: string;
  email?: string;
  phone?: string;
};

export const backfillSuppliersCatalog = internalMutation({
  args: {
    dryRun: v.optional(v.boolean()),
  },
  returns: v.object({
    scanned: v.number(),
    updated: v.number(),
    contactsCreated: v.number(),
    skipped: v.number(),
  }),
  handler: async (ctx, args) => {
    const dryRun = args.dryRun ?? false;
    const suppliers = (await ctx.db
      .query("suppliers")
      .collect()) as LegacySupplier[];
    let updated = 0;
    let contactsCreated = 0;
    let skipped = 0;

    for (const supplier of suppliers) {
      const needsActive = supplier.active === undefined;
      const needsCreatedAt = supplier.createdAt === undefined;
      const hasLegacyFields =
        supplier.isActive !== undefined ||
        supplier.address !== undefined ||
        supplier.contactName !== undefined ||
        supplier.email !== undefined ||
        supplier.phone !== undefined;

      if (!needsActive && !needsCreatedAt && !hasLegacyFields) {
        skipped++;
        continue;
      }

      const existingContact = await ctx.db
        .query("supplierContacts")
        .withIndex("by_supplier", (q) => q.eq("supplierId", supplier._id))
        .first();

      const contactName = supplier.contactName?.trim();
      const shouldCreateContact =
        !existingContact &&
        Boolean(
          contactName || supplier.email?.trim() || supplier.phone?.trim()
        );

      const address = supplier.address?.trim();
      let notes = supplier.notes;
      if (address && !notes?.includes(address)) {
        const addressLine = `Endereço: ${address}`;
        notes = notes?.trim()
          ? `${notes.trim()}\n${addressLine}`
          : addressLine;
      }

      if (!dryRun) {
        if (shouldCreateContact) {
          await ctx.db.insert("supplierContacts", {
            supplierId: supplier._id,
            name: contactName || supplier.name,
            email: supplier.email?.trim() || undefined,
            whatsapp: supplier.phone?.trim() || undefined,
            createdAt: supplier._creationTime,
          });
          contactsCreated++;
        }

        await ctx.db.replace("suppliers", supplier._id, {
          name: supplier.name,
          notes,
          active: supplier.active ?? supplier.isActive ?? true,
          createdAt: supplier.createdAt ?? supplier._creationTime,
        });
      } else if (shouldCreateContact) {
        contactsCreated++;
      }

      updated++;
    }

    return {
      scanned: suppliers.length,
      updated,
      contactsCreated,
      skipped,
    };
  },
});

/**
 * Importação avulsa (nunca roda sozinha): preenche `laborPriceCents` dos
 * materiais cujo nome normalizado (família, ou família + variante) é igual ao
 * de uma entrada do catálogo embutido do RLP Takeoff com mão de obra > 0 na
 * mesma unidade; nomes iguais em outra unidade só aparecem em
 * `skippedUnitMismatch`.
 * Materiais que já têm mão de obra ficam como estão, salvo `overwrite`.
 * Por padrão só simula (`dryRun: true`). `entries` são as entradas de
 * `apps/takeoff/src/data/catalog.seed.json` com `laborPrice` > 0, só com
 * `name`, `unit` e `laborPrice`. Não grava auditoria: confira a simulação antes.
 */
export const importSeedLaborPrices = internalMutation({
  args: {
    entries: v.array(
      v.object({ name: v.string(), unit: v.string(), laborPrice: v.number() })
    ),
    dryRun: v.optional(v.boolean()),
    overwrite: v.optional(v.boolean()),
  },
  returns: v.object({
    dryRun: v.boolean(),
    updated: v.number(),
    alreadySet: v.number(),
    ambiguous: v.array(v.string()),
    // Mesmo nome, unidade diferente: listados para revisão, nunca gravados.
    skippedUnitMismatch: v.array(
      v.object({
        materialId: v.id("materials"),
        materialName: v.string(),
        materialUnit: v.string(),
        seedName: v.string(),
        seedUnits: v.array(v.string()),
      })
    ),
    matches: v.array(
      v.object({
        materialId: v.id("materials"),
        materialName: v.string(),
        seedName: v.string(),
        laborPriceCents: v.number(),
      })
    ),
  }),
  handler: async (ctx, args) => {
    const dryRun = args.dryRun ?? true;
    // eslint-disable-next-line @convex-dev/no-collect-in-query -- catálogo limitado (centenas de materiais), lido uma vez numa migração manual
    const materials = await ctx.db
      .query("materials")
      .withIndex("by_active", (q) => q.eq("active", true))
      .collect();
    const plan = planSeedLaborPrices(materials, args.entries, {
      overwrite: args.overwrite,
    });
    if (!dryRun) {
      const now = Date.now();
      for (const match of plan.matches) {
        await ctx.db.patch("materials", match.materialId, {
          laborPriceCents: match.laborPriceCents,
          laborPriceUpdatedAt: now,
          updatedAt: now,
        });
      }
    }
    return {
      dryRun,
      updated: dryRun ? 0 : plan.matches.length,
      alreadySet: plan.alreadySet,
      ambiguous: plan.ambiguous,
      skippedUnitMismatch: plan.skippedUnitMismatch,
      matches: plan.matches,
    };
  },
});

/**
 * Usuários criados a partir do username (sem nome no Clerk) ficaram com o nome
 * todo em minúsculas. Põe a inicial em maiúscula. Idempotente; tabela pequena.
 *
 *   npx convex run --prod migrations:backfillCapitalizeUserNames '{"dryRun":true}'
 *   npx convex run --prod migrations:backfillCapitalizeUserNames '{}'
 */
export const backfillCapitalizeUserNames = internalMutation({
  args: { dryRun: v.optional(v.boolean()) },
  returns: v.object({
    scanned: v.number(),
    updated: v.number(),
    names: v.array(v.string()),
  }),
  handler: async (ctx, args) => {
    const users = await ctx.db.query("users").collect();
    const names: string[] = [];
    for (const user of users) {
      const name = capitalizeFirst(user.name);
      if (name === user.name) continue;
      names.push(`${user.name} → ${name}`);
      if (!args.dryRun) {
        await ctx.db.patch("users", user._id, { name });
      }
    }
    return { scanned: users.length, updated: names.length, names };
  },
});

/**
 * Migra o acesso dos usuários para `roles`: preenche a partir do par legado
 * cargo + departamento (rolesFromLegacy, mesmas permissões efetivas) em quem
 * ainda não tem, e apaga `role`/`department` de todos. Idempotente. Rodar uma
 * vez após o deploy:
 *
 *   npx convex run migrations:migrateUserAccess
 *
 * Depois disso `roles` pode virar obrigatório e `role`/`department` saem do
 * schema (passo final).
 */
export const migrateUserAccess = internalMutation({
  args: {},
  returns: v.object({ updated: v.number(), skipped: v.number() }),
  handler: async (ctx) => {
    const users = await ctx.db.query("users").collect();
    let updated = 0;
    let skipped = 0;
    for (const user of users) {
      const clean = user.roles !== undefined && user.role === undefined && user.department === undefined;
      if (clean) {
        skipped += 1;
        continue;
      }
      await ctx.db.patch("users", user._id, {
        roles: user.roles ?? rolesFromLegacy(user.role ?? "operator", user.department),
        role: undefined,
        department: undefined,
      });
      updated += 1;
    }
    return { updated, skipped };
  },
});

/**
 * Converte a jornada antiga do ponto (a da empresa e as próprias das pessoas)
 * em horários com nome, de hoje em diante (Ponto → Horários). Os dias de
 * trabalho são os dias dos lembretes (padrão segunda a sexta); os outros ficam
 * de folga. As linhas antigas de `clockScheduleChanges` ficam: os dias
 * anteriores continuam lidos pela jornada da época. Sem rodar, nada muda: a
 * jornada antiga continua valendo até o RH escolher um horário. Idempotente.
 * Rodar uma vez após o deploy:
 *
 *   npx convex run migrations:migrateWorkSchedules
 */
export const migrateWorkSchedules = internalMutation({
  args: {},
  returns: v.object({
    created: v.number(),
    companyMigrated: v.boolean(),
    peopleMigrated: v.number(),
  }),
  handler: async (ctx) => await mutatePonto(ctx, components.ponto.migration.migrateWorkSchedules, {}),
});

/**
 * Ponto vira REP-P (Portaria 671, Anexo IX): leva o que já existe para a ARP.
 *
 * 1. Grava o registro "2" do empregador (se a identificação já está em
 *    Configurar) e a inclusão ("5") de quem bate ponto e tem CPF, com os NSR
 *    seguintes aos das marcações que já existem (nenhum NSR muda).
 * 2. Calcula o hash do registro "7" das marcações antigas, em ordem de NSR
 *    desde o 1, com o CPF que o AFD já usava (histórico de CPFs), em lotes
 *    agendados (`backfillPunchAfdHashes`). Marcações feitas enquanto ela
 *    roda ficam com o hash "em cálculo" e entram no lote delas.
 *
 * Informe antes os CPFs que faltam (Ponto → Configurar → Quem bate ponto):
 * a marcação antiga sem CPF fica com zeros no AFD para sempre. Idempotente.
 * Rodar uma vez após o deploy:
 *
 *   npx convex run migrations:startRepRegistry
 */
export const startRepRegistry = internalMutation({
  args: {},
  returns: v.object({ employer: v.boolean(), people: v.number() }),
  handler: async (ctx) => {
    const state = await mutatePonto(ctx, components.ponto.migration.recordInitialArp, {});
    await ctx.scheduler.runAfter(0, internal.migrations.backfillPunchAfdHashes, { afterNsr: 0 });
    return state;
  },
});

/** Um lote do passo 2 de `startRepRegistry`; agenda o seguinte. */
export const backfillPunchAfdHashes = internalMutation({
  args: { afterNsr: v.number() },
  returns: v.object({ filled: v.number(), nextAfterNsr: v.union(v.number(), v.null()) }),
  handler: async (ctx, args) => {
    const result = await mutatePonto(ctx, components.ponto.migration.backfillAfdHashes, args);
    if (result.nextAfterNsr !== null) {
      await ctx.scheduler.runAfter(0, internal.migrations.backfillPunchAfdHashes, {
        afterNsr: result.nextAfterNsr,
      });
    }
    return result;
  },
});

/**
 * Uso único: as OCs que foram gravadas como propostas de fornecedor
 * (`quoteProposals` com um preço "vb") viram ordens de compra
 * (`purchaseOrders`). Simula por padrão; rode primeiro com `dryRun` e confira
 * o relatório (número, valor, NF, datas lidas das observações). Com
 * `dryRun: false` lança as OCs (upsert por número + obra: pode repetir) e, com
 * `deleteSource: true`, apaga a proposta e o preço "vb" de cada OC lançada.
 * Só propostas cujas linhas são todas "vb" (sem material) viram OC: uma
 * proposta com preços de material fica no histórico de preços.
 *
 * Lê 100 propostas por chamada: enquanto `isDone` vier false, chame de novo
 * com `cursor` = `continueCursor` (com os mesmos `dryRun` e `deleteSource`).
 *
 *   npx convex run --prod migrations:migrateQuoteProposalsToPurchaseOrders \
 *     '{"legacyNumber":1779}' --identity '{"subject":"<clerkId de um admin>"}'
 */
export const migrateQuoteProposalsToPurchaseOrders = adminMutation({
  args: {
    legacyNumber: v.number(),
    dryRun: v.optional(v.boolean()),
    deleteSource: v.optional(v.boolean()),
    cursor: v.optional(v.union(v.string(), v.null())),
  },
  returns: v.object({
    projectId: v.id("projects"),
    items: v.array(migrationItemValidator),
    continueCursor: v.string(),
    isDone: v.boolean(),
  }),
  handler: async (ctx, args) => {
    return await migrateQuoteProposalsToOrders(ctx, ctx.user, {
      legacyNumber: args.legacyNumber,
      dryRun: args.dryRun ?? true,
      deleteSource: args.deleteSource ?? false,
      cursor: args.cursor ?? null,
    });
  },
});

const CONTRADICTION_CHECKS = {
  medicoes: async (ctx: QueryCtx, page: PaginationOptions) => {
    const rows = await ctx.db.query("medicoes").paginate(page);
    return { ...rows, page: rows.page.map((row) => contradiction(row, medicaoRecords.contradictions(row))) };
  },
  employees: async (ctx: QueryCtx, page: PaginationOptions) => {
    const rows = await ctx.db.query("employees").paginate(page);
    return { ...rows, page: rows.page.map((row) => contradiction(row, employeeRecords.contradictions(row))) };
  },
  materials: async (ctx: QueryCtx, page: PaginationOptions) => {
    const rows = await ctx.db.query("materials").paginate(page);
    return { ...rows, page: rows.page.map((row) => contradiction(row, materialRecords.contradictions(row))) };
  },
  priceEvents: async (ctx: QueryCtx, page: PaginationOptions) => {
    const rows = await ctx.db.query("priceEvents").paginate(page);
    return { ...rows, page: rows.page.map((row) => contradiction(row, priceEventRecords.contradictions(row))) };
  },
  projectEquipment: async (ctx: QueryCtx, page: PaginationOptions) => {
    const rows = await ctx.db.query("projectEquipment").paginate(page);
    const checked = rows.page.map(async (row) => ({
      id: row._id,
      fields: (await slotDisagreesWithEquipment(ctx, row)) ? ["status"] : [],
    }));
    return { ...rows, page: await Promise.all(checked) };
  },
};

function contradiction(row: { _id: string }, wrong: object) {
  return { id: row._id, fields: Object.keys(wrong) };
}

/**
 * Só leitura: os registros gravados em contradição antes de `derivedTable`
 * (status e campos repetidos em desacordo), pelas mesmas regras que valem na
 * gravação. Cada um se acerta sozinho na próxima vez que alguém o edita.
 *
 * Lê 500 registros por chamada: enquanto `isDone` vier false, chame de novo
 * com `cursor` = `continueCursor`.
 *
 *   npx convex run --prod migrations:findContradictions '{"table":"medicoes"}'
 */
export const findContradictions = internalQuery({
  args: {
    table: v.union(
      v.literal("medicoes"),
      v.literal("employees"),
      v.literal("materials"),
      v.literal("priceEvents"),
      v.literal("projectEquipment")
    ),
    cursor: v.optional(v.union(v.string(), v.null())),
  },
  returns: v.object({
    found: v.array(v.object({ id: v.string(), fields: v.array(v.string()) })),
    continueCursor: v.string(),
    isDone: v.boolean(),
  }),
  handler: async (ctx, args) => {
    const { page, continueCursor, isDone } = await CONTRADICTION_CHECKS[args.table](ctx, {
      numItems: 500,
      cursor: args.cursor ?? null,
    });
    return { found: page.filter(({ fields }) => fields.length > 0), continueCursor, isDone };
  },
});
