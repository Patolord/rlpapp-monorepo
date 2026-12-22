import { describe, expect, test } from "vitest";
import { api } from "../convex/_generated/api";
import { parseLegacyOrderNotes } from "../convex/model/procurement/purchaseOrderMigration";
import { setup, withUser } from "./helpers";

// A obra vista pelas compras: obras cadastradas pelo número legado, o contrato
// de material, o resumo comprado × contrato e a migração das OCs que foram
// gravadas como propostas.

/** Meio-dia em Brasília (UTC-3) como instante UTC. */
const brt = (y: number, m: number, d: number) => Date.UTC(y, m - 1, d, 15);

async function seed() {
  const t = setup();
  const ids = await t.run(async (ctx) => {
    const createdAt = brt(2025, 1, 1);
    const customerId = await ctx.db.insert("customers", {
      name: "Construtora Alfa",
      nameNormalized: "construtora alfa",
      active: true,
      createdAt,
    });
    const projectId = await ctx.db.insert("projects", {
      name: "Residencial Aurora",
      slug: "residencial-aurora",
      customerId,
      legacyNumber: 1779,
      floors: [],
      createdAt,
    });
    return { customerId, projectId };
  });
  const admin = await withUser(t, { clerkId: "admin_1", name: "Admin", roles: ["admin"] });
  return { t, ids, admin };
}

describe("projects:upsertByLegacyNumber", () => {
  test("cria sem cliente, com PRC e pasta do SharePoint, e repetir atualiza", async () => {
    const { admin } = await seed();
    const created = await admin.mutation(api.projects.upsertByLegacyNumber, {
      legacyNumber: 1825,
      name: "Obra 1825",
      prcNumber: "26.37475aprc",
      openedAt: brt(2026, 5, 4),
      sharePointFolderUrl: "https://rlpeng.sharepoint.com/sites/Projetos/1825",
    });
    expect(created.created).toBe(true);

    const again = await admin.mutation(api.projects.upsertByLegacyNumber, {
      legacyNumber: 1825,
      sharePointFolderItemId: "01ABCDEF",
    });
    expect(again).toEqual({ projectId: created.projectId, created: false });

    const projects = await admin.query(api.projects.list, {});
    const project = projects.find((p) => p._id === created.projectId);
    expect(project).toMatchObject({
      name: "Obra 1825",
      customerId: null,
      prcNumber: "26.37475APRC",
      openedAt: brt(2026, 5, 4),
      sharePointFolderUrl: "https://rlpeng.sharepoint.com/sites/Projetos/1825",
      sharePointFolderItemId: "01ABCDEF",
    });
  });

  test("criar exige nome; link de pasta fora do SharePoint é recusado", async () => {
    const { admin } = await seed();
    await expect(
      admin.mutation(api.projects.upsertByLegacyNumber, { legacyNumber: 1826 })
    ).rejects.toThrow(/Informe o nome/);
    await expect(
      admin.mutation(api.projects.upsertByLegacyNumber, {
        legacyNumber: 1779,
        sharePointFolderUrl: "https://example.com/pasta",
      })
    ).rejects.toThrow(/SharePoint/);
  });
});

describe("purchaseOrders:projectSummary", () => {
  test("contrato de material (PRC) menos o comprado, sem canceladas, rascunhos e reemitidas", async () => {
    const { admin, ids } = await seed();
    await admin.mutation(api.contracts.upsert, {
      title: "Climatização",
      direction: "client_sale",
      kind: "base",
      projectId: ids.projectId,
      customerId: ids.customerId,
      materialsValueCents: 10_000_000,
      laborValueCents: 4_000_000,
      serviceItems: [{ description: "Instalação VRF", valueCents: 14_000_000 }],
      externalSource: "PRC",
      externalId: "26.37475APRC",
    });
    const order = (number: string, amountCents: number, extra: Record<string, unknown> = {}) =>
      admin.mutation(api.purchaseOrders.upsert, {
        number,
        projectId: ids.projectId,
        supplierNameRaw: "Dufrio",
        amountCents,
        issuedAt: brt(2026, 3, 10),
        ...extra,
      });
    await order("26.37001CO", 3_000_000, { billing: "direct" });
    await order("26.37002CO", 1_000_000, { billing: "rlp" });
    await order("26.37003CO", 500_000, { status: "cancelled" });
    await order("26.37004CO", 700_000, { status: "draft" });
    const old = await order("26.37005CO", 2_000_000);
    await order("26.37006CO", 2_100_000, { supersedesId: old.purchaseOrderId });

    const summary = await admin.query(api.purchaseOrders.projectSummary, {
      projectId: ids.projectId,
    });
    expect(summary).toMatchObject({
      materialsContractCents: 10_000_000,
      laborContractCents: 4_000_000,
      contractValueCents: 14_000_000,
      purchasedCents: 6_100_000,
      purchasedDirectCents: 3_000_000,
      purchasedRlpCents: 3_100_000,
      balanceCents: 3_900_000,
      orderCount: 6,
      complete: true,
      ordersComplete: true,
      contractsComplete: true,
    });
  });
});

describe("migrations:migrateQuoteProposalsToPurchaseOrders", () => {
  test("lê número, NF, autorização e entrega das observações", () => {
    expect(
      parseLegacyOrderNotes(
        "OC 26.37838CO - Autorizado em 12/03/2026 por Rodrigo. Entregue em 25/03/26. NF 15974"
      )
    ).toEqual({
      number: "26.37838CO",
      issuedAt: undefined,
      invoiceNumber: "15974",
      deliveredAt: brt(2026, 3, 25),
      expectedDeliveryAt: undefined,
      authorizedAt: brt(2026, 3, 12),
      authorizedBy: "Rodrigo",
    });
  });

  test("lê rótulos acentuados e não toma a previsão de entrega por entrega feita", () => {
    expect(
      parseLegacyOrderNotes(
        "Emissão em 10/03/2026. Autorização em 11/03/2026. Previsão de entrega em 25/03/2026"
      )
    ).toMatchObject({
      issuedAt: brt(2026, 3, 10),
      authorizedAt: brt(2026, 3, 11),
      expectedDeliveryAt: brt(2026, 3, 25),
      deliveredAt: undefined,
    });
    expect(parseLegacyOrderNotes("Entrega realizada em 02/04/2026").deliveredAt).toBe(
      brt(2026, 4, 2)
    );
    // O boleto também é "recebido": só "material recebido" conta como entrega.
    expect(parseLegacyOrderNotes("Boleto recebido em 25/03/2026").deliveredAt).toBeUndefined();
    expect(parseLegacyOrderNotes("Material recebido em 25/03/2026").deliveredAt).toBe(
      brt(2026, 3, 25)
    );
  });

  test("simula, depois lança as OCs e apaga a proposta e o preço vb", async () => {
    const { t, admin, ids } = await seed();
    const proposalId = await t.run(async (ctx) => {
      const proposalId = await ctx.db.insert("quoteProposals", {
        supplierNameRaw: "Dufrio",
        receivedAt: brt(2026, 3, 10),
        weekStart: brt(2026, 3, 9),
        projectId: ids.projectId,
        notes: "OC 26.37838CO. Autorizado em 12/03/2026. NF 15974",
        createdAt: brt(2026, 3, 10),
      });
      await ctx.db.insert("priceEvents", {
        rawDescription: "vb",
        supplierNameRaw: "Dufrio",
        unitPriceCents: 1_250_000,
        quantity: 1,
        source: "purchase",
        occurredAt: brt(2026, 3, 10),
        projectId: ids.projectId,
        quoteProposalId: proposalId,
        reviewStatus: "unreviewed",
        needsReview: true,
        createdAt: brt(2026, 3, 10),
      });
      // Uma proposta de verdade (sem número de OC) fica onde está.
      await ctx.db.insert("quoteProposals", {
        supplierNameRaw: "Frigelar",
        receivedAt: brt(2026, 3, 11),
        weekStart: brt(2026, 3, 9),
        projectId: ids.projectId,
        createdAt: brt(2026, 3, 11),
      });
      // Preços de material ligados a uma OC: histórico de preços, não vira OC.
      const priced = await ctx.db.insert("quoteProposals", {
        supplierNameRaw: "Dufrio",
        receivedAt: brt(2026, 3, 12),
        weekStart: brt(2026, 3, 9),
        projectId: ids.projectId,
        reference: "26.37839CO",
        createdAt: brt(2026, 3, 12),
      });
      await ctx.db.insert("priceEvents", {
        rawDescription: "Tubo de cobre 1/4",
        supplierNameRaw: "Dufrio",
        unitPriceCents: 12_990,
        quantity: 120,
        source: "purchase",
        occurredAt: brt(2026, 3, 12),
        projectId: ids.projectId,
        quoteProposalId: priced,
        reviewStatus: "unreviewed",
        needsReview: true,
        createdAt: brt(2026, 3, 12),
      });
      return proposalId;
    });

    const dry = await admin.mutation(api.migrations.migrateQuoteProposalsToPurchaseOrders, {
      legacyNumber: 1779,
    });
    expect(dry.items.map((item) => item.outcome).sort()).toEqual([
      "skipped",
      "skipped",
      "would_create",
    ]);
    expect(dry.isDone).toBe(true);
    expect(
      (await admin.query(api.purchaseOrders.list, { projectId: ids.projectId })).orders
    ).toEqual([]);

    const run = await admin.mutation(api.migrations.migrateQuoteProposalsToPurchaseOrders, {
      legacyNumber: 1779,
      dryRun: false,
      deleteSource: true,
    });
    const migrated = run.items.find((item) => item.proposalId === proposalId);
    expect(migrated).toMatchObject({ outcome: "created", number: "26.37838CO", sourceDeleted: true });

    const {
      orders: [order],
    } = await admin.query(api.purchaseOrders.list, { projectId: ids.projectId });
    expect(order).toMatchObject({
      number: "26.37838CO",
      amountCents: 1_250_000,
      status: "invoiced",
      invoiceNumber: "15974",
      authorizedAt: brt(2026, 3, 12),
      externalSource: "CO",
      externalId: "26.37838CO",
    });
    const leftovers = await t.run(async (ctx) => ({
      proposals: await ctx.db.query("quoteProposals").collect(),
      prices: await ctx.db.query("priceEvents").collect(),
    }));
    expect(leftovers.proposals).toHaveLength(2);
    expect(leftovers.prices.map((price) => price.rawDescription)).toEqual(["Tubo de cobre 1/4"]);
  });

  test("segue do cursor depois de uma página só de propostas puladas", async () => {
    const { t, admin, ids } = await seed();
    await t.run(async (ctx) => {
      for (let i = 0; i < 100; i++) {
        await ctx.db.insert("quoteProposals", {
          supplierNameRaw: "Frigelar",
          receivedAt: brt(2026, 2, 1) + i,
          weekStart: brt(2026, 1, 26),
          projectId: ids.projectId,
          createdAt: brt(2026, 2, 1),
        });
      }
      const proposalId = await ctx.db.insert("quoteProposals", {
        supplierNameRaw: "Dufrio",
        receivedAt: brt(2026, 3, 10),
        weekStart: brt(2026, 3, 9),
        projectId: ids.projectId,
        notes: "OC 26.37838CO",
        createdAt: brt(2026, 3, 10),
      });
      await ctx.db.insert("priceEvents", {
        rawDescription: "vb",
        supplierNameRaw: "Dufrio",
        unitPriceCents: 1_250_000,
        quantity: 1,
        source: "purchase",
        occurredAt: brt(2026, 3, 10),
        projectId: ids.projectId,
        quoteProposalId: proposalId,
        reviewStatus: "unreviewed",
        needsReview: true,
        createdAt: brt(2026, 3, 10),
      });
    });
    const first = await admin.mutation(api.migrations.migrateQuoteProposalsToPurchaseOrders, {
      legacyNumber: 1779,
    });
    expect(first.isDone).toBe(false);
    expect(first.items.every((item) => item.outcome === "skipped")).toBe(true);
    const second = await admin.mutation(api.migrations.migrateQuoteProposalsToPurchaseOrders, {
      legacyNumber: 1779,
      cursor: first.continueCursor,
    });
    expect(second.items.map((item) => item.outcome)).toEqual(["would_create"]);
  });
});

describe("migração das OCs: propostas que ficam para conferir", () => {
  test("proposta com preços além do que a migração lê, ou observações longas, fica", async () => {
    const { t, admin, ids } = await seed();
    await t.run(async (ctx) => {
      const many = await ctx.db.insert("quoteProposals", {
        supplierNameRaw: "Dufrio",
        receivedAt: brt(2026, 3, 10),
        weekStart: brt(2026, 3, 9),
        projectId: ids.projectId,
        reference: "26.37838CO",
        createdAt: brt(2026, 3, 10),
      });
      for (let i = 0; i < 201; i++) {
        await ctx.db.insert("priceEvents", {
          rawDescription: "vb",
          supplierNameRaw: "Dufrio",
          unitPriceCents: 100,
          quantity: 1,
          source: "purchase",
          occurredAt: brt(2026, 3, 10),
          projectId: ids.projectId,
          quoteProposalId: many,
          reviewStatus: "unreviewed",
          needsReview: true,
          createdAt: brt(2026, 3, 10),
        });
      }
      await ctx.db.insert("quoteProposals", {
        supplierNameRaw: "Dufrio",
        receivedAt: brt(2026, 3, 11),
        weekStart: brt(2026, 3, 9),
        projectId: ids.projectId,
        notes: `OC 26.37839CO\n${"autoriza".repeat(8000)}`,
        createdAt: brt(2026, 3, 11),
      });
    });
    const started = Date.now();
    const dry = await admin.mutation(api.migrations.migrateQuoteProposalsToPurchaseOrders, {
      legacyNumber: 1779,
    });
    expect(Date.now() - started).toBeLessThan(5000);
    expect(dry.items.map((item) => [item.outcome, item.message]).sort()).toEqual([
      ["skipped", "Observações longas demais para uma OC (até 4.000 caracteres): confira à mão"],
      ["skipped", "Proposta com mais de 200 preços: confira à mão"],
    ]);
  });
});
