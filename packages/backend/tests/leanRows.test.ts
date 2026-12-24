import { expandPriceEventRow } from "@rlpapp/shared/compras/priceEventRows";
import { expandPurchaseOrderRows } from "@rlpapp/shared/compras/purchaseOrderRows";
import { purchaseOrderQueryNow } from "@rlpapp/shared/compras/purchaseOrders";
import { expandTakeoffItems } from "@rlpapp/shared/takeoff/takeoffItemRows";
import { beforeEach, describe, expect, test } from "vitest";

import { api } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { setup, withUser } from "./helpers";

/**
 * As consultas enxutas das telas têm que dizer o mesmo que as completas, que os
 * apps já instalados continuam chamando.
 */
const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 11, 22, 15);
const page = { numItems: 50, cursor: null };

let t: ReturnType<typeof setup>;
let admin: Awaited<ReturnType<typeof withUser>>;
let projectIds: Id<"projects">[];
let takeoffId: Id<"takeoffs">;

/** Os campos de `lean` como a consulta completa os devolve. */
function sameFields(full: object, lean: object) {
  return Object.fromEntries(
    Object.keys(lean).map((key) => [key, (full as Record<string, unknown>)[key]])
  );
}

function withoutNulls(row: object) {
  return Object.fromEntries(Object.entries(row).filter(([, value]) => value !== null));
}

beforeEach(async () => {
  t = setup();
  admin = await withUser(t, { clerkId: "admin", name: "Ana Exemplo", roles: ["admin"] });
  await t.run(async (ctx) => {
    const { db } = ctx;
    const userId = (await db.query("users").first())!._id;
    const createdAt = NOW - 100 * DAY;
    const project = (name: string, extra: { slug?: string; legacyNumber?: number }) =>
      db.insert("projects", { name, floors: [], status: "in_progress", createdAt, ...extra });
    projectIds = [
      await project("Torre Modelo", { slug: "torre-modelo", legacyNumber: 1700 }),
      await project("Galpão Modelo", {}),
    ];
    const cobre = await db.insert("materials", {
      name: "Tubo de Cobre",
      variantLabel: '1/4"',
      sku: "MAT-000001",
      category: "Tubulações",
      unit: "m",
      active: true,
      status: "active",
      createdAt,
    });
    await db.insert("materials", { name: "Grelha", active: true, status: "draft", createdAt });
    await db.insert("materials", { name: "Fora de linha", active: false, status: "archived", createdAt });
    const supplierId = await db.insert("suppliers", {
      name: "Distribuidora Modelo",
      categories: ["HVAC"],
      paymentTerms: "28 DDL",
      defaultLeadTimeDays: 7,
      notes: "Entrega própria",
      active: true,
      createdAt,
    });
    await db.insert("suppliers", { name: "Fornecedor Inativo", active: false, createdAt });

    const order = {
      amountCents: 1000,
      issuedAt: NOW - 20 * DAY,
      createdByUserId: userId,
      createdAt,
    };
    const replaced = await db.insert("purchaseOrders", {
      ...order,
      number: "26.10001CO",
      projectId: projectIds[0]!,
      supplierId,
      discipline: "HVAC",
      description: "Tubos",
      expectedDeliveryAt: Date.UTC(2026, 11, 21, 12),
      pdfSharePointUrl: "https://exemplo.sharepoint.com/oc.pdf",
      status: "authorized",
    });
    await db.insert("purchaseOrders", {
      ...order,
      number: "26.10002CO",
      projectId: projectIds[1]!,
      status: "awaiting_authorization",
    });
    await db.insert("purchaseOrders", {
      ...order,
      number: "26.10003CO",
      projectId: projectIds[0]!,
      supplierNameRaw: "Loja Exemplo",
      deliveredAt: NOW - DAY,
      invoiceNumber: "NF 1",
      supersedesId: replaced,
      status: "invoiced",
    });

    takeoffId = await db.insert("takeoffs", {
      projectId: projectIds[0]!,
      name: "Orçamento",
      status: "draft",
      createdAt,
      source: "desktop",
      externalId: "abc",
      publishedAt: createdAt,
      publishedByUserId: userId,
    });
    const quoted = await db.insert("takeoffItems", {
      takeoffId,
      rawDescription: "Tubo 1/4",
      quantity: 0,
      unit: "m",
      materialId: cobre,
      customDimensions: { diameterMm: 6 },
      estimatedUnitPriceCents: 900,
      notes: "Trecho novo",
      status: "matched",
      sheet: "Infra",
      section: "Térreo",
      laborUnitPriceCents: 100,
      materialTotalCents: 0,
      laborTotalCents: 0,
      sortOrder: 1,
      createdAt,
    });
    await db.insert("takeoffItems", { takeoffId, rawDescription: "Item solto", createdAt });

    // Idades de cada faixa de frescor, com e sem fornecedor, material e unidade.
    for (const [index, age] of [2, 20, 60, 200].entries()) {
      await db.insert("priceEvents", {
        materialId: index === 1 ? undefined : cobre,
        rawDescription: index === 1 ? "Item solto" : undefined,
        supplierId: index === 0 ? supplierId : undefined,
        supplierNameRaw: index === 2 ? "Loja Exemplo" : undefined,
        takeoffItemId: index === 0 ? quoted : undefined,
        unit: index === 3 ? undefined : "m",
        unitPriceCents: 1000 + index,
        source: "quote",
        occurredAt: NOW - age * DAY,
        needsReview: index === 1,
        reviewStatus: index === 1 ? "unreviewed" : undefined,
        createdAt,
      });
    }

    const central = await db.insert("inventoryLocations", {
      type: "central",
      name: "Central",
      active: true,
      createdAt,
    });
    const site = await db.insert("inventoryLocations", {
      type: "project",
      projectId: projectIds[0]!,
      name: "Obra",
      active: true,
      createdAt,
    });
    for (const locationId of [central, site]) {
      await db.insert("inventoryBalances", { locationId, materialId: cobre, quantity: 5, updatedAt: createdAt });
    }
    for (const status of ["pending_approval", "posted"] as const) {
      await db.insert("inventoryDocuments", {
        type: "transfer",
        status,
        sourceLocationId: central,
        destinationLocationId: site,
        projectId: projectIds[0]!,
        createdByUserId: userId,
        createdAt,
        updatedAt: createdAt,
      });
    }
    for (const status of ["approved", "approved", "pending"] as const) {
      await db.insert("inventoryRequests", {
        projectId: projectIds[0]!,
        status,
        requestedByUserId: userId,
        createdAt,
        updatedAt: createdAt,
      });
    }
    for (const [position, assigneeIds] of [[userId], [], [userId]].entries()) {
      await db.insert("budgetCards", {
        title: `Card ${position}`,
        client: position ? undefined : "Construtora Modelo",
        stage: "para_fazer",
        position,
        assigneeIds,
        folderItemId: position === 1 ? undefined : "item",
        folderName: position === 1 ? undefined : "Pasta",
        createdBy: userId,
        createdAt,
        updatedAt: createdAt,
      });
    }
  });
});

describe("consultas enxutas", () => {
  test("materiais e fornecedores: mesma lista e mesma ordem, sem os campos vazios", async () => {
    for (const args of [{}, { activeOnly: true }, { search: "cobre" }]) {
      const full = await admin.query(api.materials.list, args);
      const lean = await admin.query(api.materials.listRows, args);
      expect(lean).toHaveLength(full.length);
      lean.forEach((row, index) => expect(row).toEqual(sameFields(full[index]!, row)));
    }
    for (const args of [{}, { activeOnly: true }, { search: "hvac" }]) {
      const full = await admin.query(api.suppliers.list, args);
      const lean = await admin.query(api.suppliers.listRows, args);
      expect(lean).toHaveLength(full.length);
      lean.forEach((row, index) => expect(row).toEqual(sameFields(full[index]!, row)));
    }
    expect((await admin.query(api.materials.listOptions, {})).map((m) => m.name)).toEqual([
      "Grelha",
      "Tubo de Cobre",
    ]);
    expect(await admin.query(api.suppliers.listOptions, {})).toEqual([
      expect.objectContaining({ paymentTerms: "28 DDL", defaultLeadTimeDays: 7 }),
    ]);
  });

  test("OCs: a linha remontada é a da lista completa", async () => {
    for (const args of [{}, { projectId: projectIds[0]! }, { view: "overdue_delivery", now: NOW } as const]) {
      const full = await admin.query(api.purchaseOrders.list, args);
      const lean = await admin.query(api.purchaseOrders.listRows, args);
      const rows = expandPurchaseOrderRows(lean);
      expect(rows.length).toBeGreaterThan(0);
      expect(rows).toEqual(full.orders.map((order, index) => sameFields(order, rows[index]!)));
      expect(lean.complete).toBe(full.complete);
    }
    const all = await admin.query(api.purchaseOrders.listRows, {});
    expect(all.projects).toHaveLength(2);
  });

  test("OCs: o now do dia dá as mesmas filas que o do minuto", async () => {
    // Do meio-dia em Brasília até a virada do dia, hora a hora.
    for (let hour = 0; hour < 30; hour++) {
      const now = NOW + hour * 60 * 60 * 1000;
      const queryNow = purchaseOrderQueryNow(now);
      expect(await admin.query(api.purchaseOrders.overview, { now: queryNow })).toEqual(
        await admin.query(api.purchaseOrders.overview, { now })
      );
      for (const view of ["overdue_delivery", "deliveries_week"] as const) {
        expect(await admin.query(api.purchaseOrders.listRows, { view, now: queryNow })).toEqual(
          await admin.query(api.purchaseOrders.listRows, { view, now })
        );
      }
    }
  });

  test("takeoff: os itens remontados são os da consulta completa", async () => {
    const full = (await admin.query(api.takeoffs.get, { takeoffId, now: NOW }))!;
    const lean = (await admin.query(api.takeoffs.getLean, { takeoffId }))!;
    const items = expandTakeoffItems(lean, NOW);
    expect(lean.takeoff).toEqual(full.takeoff);
    expect(items[0]!.latestPrices).toHaveLength(3);
    expect(items[0]!.quotes).toHaveLength(1);
    expect(items).toEqual(
      full.items.map((item, index) => ({
        ...sameFields(item, items[index]!),
        latestPrices: item.latestPrices.map((p, i) => sameFields(p, items[index]!.latestPrices[i]!)),
        quotes: item.quotes.map((q, i) => sameFields(q, items[index]!.quotes[i]!)),
      }))
    );
    const [summary] = await admin.query(api.takeoffs.listSummaries, {});
    const [takeoff] = await admin.query(api.takeoffs.list, {});
    expect(summary).toEqual(sameFields(takeoff!, summary!));
  });

  test("preços: idade, frescor e avisos calculados no cliente são os do servidor", async () => {
    const full = await admin.query(api.priceEvents.list, { now: NOW, limit: 100 });
    const rows = (await admin.query(api.priceEvents.listRows, { limit: 100 })).map((row) =>
      expandPriceEventRow(row, NOW)
    );
    expect(rows.map((row) => row.freshness)).toEqual(["fresh", "usable", "old", "stale"]);
    expect(rows).toEqual(full.map((event, index) => sameFields(event, rows[index]!)));

    const queue = await admin.query(api.priceEvents.reviewQueue, { now: NOW });
    const review = (await admin.query(api.priceEvents.reviewRows, {})).map((row) =>
      expandPriceEventRow(row, NOW)
    );
    expect(review).toHaveLength(1);
    expect(review).toEqual(queue.map((event, index) => sameFields(event, review[index]!)));
  });

  test("estoque: saldos, resumo da obra e contagens", async () => {
    const args = { projectId: projectIds[0]!, paginationOpts: page };
    const full = await admin.query(api.inventory.listBalances, args);
    const lean = await admin.query(api.inventory.listBalanceRows, args);
    expect(lean.page).toHaveLength(1);
    expect(lean.page[0]).toEqual(withoutNulls(sameFields(full.page[0]!, lean.page[0]!)));
    expect(lean.continueCursor).toBe(full.continueCursor);

    const summaries = await admin.query(api.inventory.listProjectSummaries, {});
    for (const projectId of projectIds) {
      expect(await admin.query(api.inventory.projectSummary, { projectId })).toEqual(
        summaries.find((summary) => summary.projectId === projectId)
      );
    }
    expect(await admin.query(api.inventoryRequests.countOfficeRequests, { status: "approved" })).toBe(2);
    expect(await admin.query(api.inventory.countPendingDocuments, {})).toBe(1);
  });

  test("quadro de orçamentos: cada responsável vem uma vez só", async () => {
    const full = await admin.query(api.budgetBoard.list, {});
    const { cards, people, truncated } = await admin.query(api.budgetBoard.board, {});
    expect(people).toEqual(full.cards[0]!.assignees);
    expect(cards.map((card) => (card.assignees ?? []).map((i) => people[i]))).toEqual(
      full.cards.map((card) => card.assignees)
    );
    expect(cards.map((card) => card.folder?.name ?? null)).toEqual(
      full.cards.map((card) => card.folder?.name ?? null)
    );
    expect(truncated).toEqual(full.truncated);
  });

  test("exigem as mesmas permissões das completas", async () => {
    const helper = await withUser(t, { clerkId: "sem-acesso", roles: [] });
    const denied = [
      helper.query(api.materials.listRows, {}),
      helper.query(api.materials.listOptions, {}),
      helper.query(api.suppliers.listRows, {}),
      helper.query(api.suppliers.listOptions, {}),
      helper.query(api.purchaseOrders.listRows, {}),
      helper.query(api.takeoffs.getLean, { takeoffId }),
      helper.query(api.takeoffs.listSummaries, {}),
      helper.query(api.takeoffCatalog.currentIfChanged, {}),
      helper.query(api.priceEvents.listRows, {}),
      helper.query(api.priceEvents.reviewRows, {}),
      helper.query(api.inventory.listBalanceRows, { paginationOpts: page }),
      helper.query(api.inventory.projectSummary, { projectId: projectIds[0]! }),
      helper.query(api.inventory.countPendingDocuments, {}),
      helper.query(api.inventoryRequests.countOfficeRequests, { status: "approved" }),
      helper.query(api.budgetBoard.board, {}),
    ];
    for (const result of await Promise.allSettled(denied)) expect(result.status).toBe("rejected");
  });
});

test("catálogo do takeoff só vem quando mudou", async () => {
  const first = await admin.query(api.takeoffCatalog.currentIfChanged, {});
  const { generatedAt: _at, ...current } = await admin.query(api.takeoffCatalog.current, {});
  expect(first.catalog).toMatchObject(current);

  const again = await admin.query(api.takeoffCatalog.currentIfChanged, { knownVersion: first.version });
  expect(again).toMatchObject({ version: first.version, catalog: null });

  await t.run(async (ctx) => {
    const material = (await ctx.db.query("materials").first())!;
    await ctx.db.patch("materials", material._id, { name: "Tubo de Cobre Flexível" });
  });
  const changed = await admin.query(api.takeoffCatalog.currentIfChanged, { knownVersion: first.version });
  expect(changed.version).not.toBe(first.version);
  expect(changed.catalog?.items.map((item) => item.name)).toContain("Tubo de Cobre Flexível");
});
