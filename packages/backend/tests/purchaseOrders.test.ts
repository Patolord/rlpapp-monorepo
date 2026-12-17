import { describe, expect, test } from "vitest";
import { api } from "../convex/_generated/api";
import { setup, withUser } from "./helpers";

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
    const project = (legacyNumber: number, extra: { archivedAt?: number } = {}) =>
      ctx.db.insert("projects", {
        name: `Obra ${legacyNumber}`,
        slug: `obra-${legacyNumber}`,
        customerId,
        legacyNumber,
        floors: [],
        createdAt,
        ...extra,
      });
    return {
      customerId,
      p1779: await project(1779),
      p1766: await project(1766),
      archived: await project(1700, { archivedAt: createdAt }),
      dufrio: await ctx.db.insert("suppliers", { name: "Dufrio", active: true, createdAt }),
    };
  });
  const buyer = await withUser(t, { clerkId: "buyer_1", name: "Ana Compras", roles: ["compras"] });
  const engineer = await withUser(t, { clerkId: "eng_1", roles: ["engenharia"] });
  const admin = await withUser(t, { clerkId: "admin_1", name: "Admin", roles: ["admin"] });
  return { t, ids, buyer, engineer, admin };
}

const baseOrder = {
  number: "26.37838CO",
  projectLegacyNumber: 1779,
  supplierNameRaw: "Dufrio",
  discipline: "VRF",
  amountCents: 1_250_000,
  billing: "rlp" as const,
  deliveryLocation: "obra" as const,
  issuedAt: brt(2026, 3, 10),
};

describe("purchaseOrders: upsert e validações", () => {
  test("upsert cria pela chave número + obra e repetir não duplica nem muda nada", async () => {
    const { buyer, ids } = await seed();
    const first = await buyer.mutation(api.purchaseOrders.upsert, baseOrder);
    expect(first).toMatchObject({ created: true, changed: true, warnings: [] });

    const again = await buyer.mutation(api.purchaseOrders.upsert, baseOrder);
    expect(again).toEqual({
      purchaseOrderId: first.purchaseOrderId,
      created: false,
      changed: false,
      warnings: [],
    });

    const order = await buyer.query(api.purchaseOrders.get, {
      purchaseOrderId: first.purchaseOrderId,
    });
    expect(order).toMatchObject({
      number: "26.37838CO",
      projectId: ids.p1779,
      // Nome idêntico ao cadastro: a OC fica ligada ao fornecedor.
      supplierId: ids.dufrio,
      supplierName: "Dufrio",
      status: "awaiting_authorization",
    });
  });

  test("o mesmo número em outra obra é outra OC, com aviso", async () => {
    const { buyer } = await seed();
    await buyer.mutation(api.purchaseOrders.upsert, { ...baseOrder, number: "26.36908CO", projectLegacyNumber: 1766 });
    const other = await buyer.mutation(api.purchaseOrders.upsert, { ...baseOrder, number: "26.36908co " });
    expect(other.created).toBe(true);
    expect(other.warnings).toEqual(["A OC 26.36908CO também está lançada na obra 1766"]);
    const list = await buyer.query(api.purchaseOrders.list, { number: "26.36908CO" });
    expect(list).toHaveLength(2);
  });

  test("recusa número fora do padrão, ano que não bate, datas absurdas, valor e obra arquivada", async () => {
    const { buyer, ids } = await seed();
    await expect(
      buyer.mutation(api.purchaseOrders.upsert, { ...baseOrder, number: "26.3783CO" })
    ).rejects.toThrow(/formato AA.NNNNNCO/);
    await expect(
      buyer.mutation(api.purchaseOrders.upsert, { ...baseOrder, issuedAt: brt(2025, 12, 20) })
    ).rejects.toThrow(/é de 2026, mas a data de emissão é 20\/12\/2025/);
    await expect(
      buyer.mutation(api.purchaseOrders.upsert, { ...baseOrder, deliveredAt: brt(2184, 3, 20) })
    ).rejects.toThrow(/fora do intervalo aceito/);
    await expect(
      buyer.mutation(api.purchaseOrders.upsert, { ...baseOrder, authorizedAt: brt(1900, 3, 12) })
    ).rejects.toThrow(/fora do intervalo aceito/);
    await expect(
      buyer.mutation(api.purchaseOrders.upsert, { ...baseOrder, amountCents: 0 })
    ).rejects.toThrow(/maior que zero/);
    await expect(
      buyer.mutation(api.purchaseOrders.upsert, { ...baseOrder, projectLegacyNumber: undefined, projectId: ids.archived })
    ).rejects.toThrow(/arquivada/);
    await expect(
      buyer.mutation(api.purchaseOrders.upsert, { ...baseOrder, projectLegacyNumber: 1825 })
    ).rejects.toThrow(/Obra 1825 não encontrada/);
  });

  test("status inferido dos dados e NF obrigatória para faturada", async () => {
    const { buyer } = await seed();
    const invoiced = await buyer.mutation(api.purchaseOrders.upsert, {
      ...baseOrder,
      authorizedAt: brt(2026, 3, 11),
      deliveredAt: brt(2026, 3, 20),
      invoiceNumber: "15974",
    });
    const order = await buyer.query(api.purchaseOrders.get, {
      purchaseOrderId: invoiced.purchaseOrderId,
    });
    expect(order?.status).toBe("invoiced");
    await expect(
      buyer.mutation(api.purchaseOrders.upsert, {
        ...baseOrder,
        number: "26.37839CO",
        status: "invoiced",
      })
    ).rejects.toThrow(/nota fiscal/);
  });

  test("recarregar com NF avança a OC; sem dados novos ela não volta", async () => {
    const { buyer } = await seed();
    const { purchaseOrderId } = await buyer.mutation(api.purchaseOrders.upsert, baseOrder);
    await buyer.mutation(api.purchaseOrders.setStatus, { purchaseOrderId, status: "authorized" });
    // A planilha ainda sem autorização não faz a OC voltar.
    await buyer.mutation(api.purchaseOrders.upsert, baseOrder);
    expect((await buyer.query(api.purchaseOrders.get, { purchaseOrderId }))?.status).toBe("authorized");
    await buyer.mutation(api.purchaseOrders.upsert, { ...baseOrder, invoiceNumber: "2031" });
    expect((await buyer.query(api.purchaseOrders.get, { purchaseOrderId }))?.status).toBe("invoiced");
  });

  test("faturamento direto fica com o cliente da obra", async () => {
    const { buyer, ids } = await seed();
    const { purchaseOrderId } = await buyer.mutation(api.purchaseOrders.upsert, {
      ...baseOrder,
      billing: "direct",
    });
    const order = await buyer.query(api.purchaseOrders.get, { purchaseOrderId });
    expect(order).toMatchObject({
      billing: "direct",
      billedToCustomerId: ids.customerId,
      billedToCustomerName: "Construtora Alfa",
    });
  });

  test("engenharia lê as OCs (vê contratos) mas não lança", async () => {
    const { buyer, engineer, ids } = await seed();
    await buyer.mutation(api.purchaseOrders.upsert, baseOrder);
    expect(await engineer.query(api.purchaseOrders.list, { projectId: ids.p1779 })).toHaveLength(1);
    await expect(
      engineer.mutation(api.purchaseOrders.upsert, { ...baseOrder, number: "26.37840CO" })
    ).rejects.toThrow(/ordens de compra/);
  });
});

describe("purchaseOrders: lote, número e status", () => {
  test("bulkUpsert devolve o resultado de cada item e um erro não derruba os outros", async () => {
    const { buyer } = await seed();
    const results = await buyer.mutation(api.purchaseOrders.bulkUpsert, {
      items: [
        { ...baseOrder, number: "25.35571CO", issuedAt: brt(2025, 8, 1) },
        { ...baseOrder, number: "25.35572CO", issuedAt: brt(2025, 8, 2), deliveredAt: brt(8761, 11, 15) },
        { ...baseOrder, number: "27.00001CO", issuedAt: brt(2027, 1, 5) },
        { ...baseOrder, number: "25.35571CO", issuedAt: brt(2025, 8, 1) },
      ],
    });
    expect(results.map((r) => r.outcome)).toEqual(["created", "error", "error", "unchanged"]);
    expect(results[1]!.message).toMatch(/fora do intervalo/);
    expect(results[2]!.message).toMatch(/A partir de 01\/01\/2027 a OC nasce no app/);
    // O item recusado não deixou nada gravado.
    expect(await buyer.query(api.purchaseOrders.list, { number: "25.35572CO" })).toEqual([]);
  });

  test("create sem número continua a sequência com o ano corrente", async () => {
    const { buyer } = await seed();
    await buyer.mutation(api.purchaseOrders.upsert, baseOrder);
    const created = await buyer.mutation(api.purchaseOrders.create, {
      ...baseOrder,
      number: undefined,
      issuedAt: Date.now(),
    });
    const year = String(new Date(Date.now() - 3 * 3600_000).getUTCFullYear() % 100).padStart(2, "0");
    expect(created.number).toBe(`${year}.37839CO`);
    await expect(
      buyer.mutation(api.purchaseOrders.create, baseOrder)
    ).rejects.toThrow(/já está lançada na obra 1779/);
  });

  test("setStatus segue o fluxo e registra quem e quando", async () => {
    const { buyer } = await seed();
    const { purchaseOrderId } = await buyer.mutation(api.purchaseOrders.upsert, baseOrder);
    await expect(
      buyer.mutation(api.purchaseOrders.setStatus, { purchaseOrderId, status: "delivered" })
    ).rejects.toThrow(/não pode ir para .{1,2}Entregue/);

    await buyer.mutation(api.purchaseOrders.setStatus, {
      purchaseOrderId,
      status: "authorized",
      at: brt(2026, 3, 12),
    });
    await buyer.mutation(api.purchaseOrders.setStatus, {
      purchaseOrderId,
      status: "delivered",
      at: brt(2026, 3, 25),
      by: "João (almoxarifado)",
    });
    await expect(
      buyer.mutation(api.purchaseOrders.setStatus, { purchaseOrderId, status: "invoiced" })
    ).rejects.toThrow(/nota fiscal/);
    await buyer.mutation(api.purchaseOrders.setStatus, {
      purchaseOrderId,
      status: "invoiced",
      invoiceNumber: "NF 2031",
    });
    const order = await buyer.query(api.purchaseOrders.get, { purchaseOrderId });
    expect(order).toMatchObject({
      status: "invoiced",
      authorizedAt: brt(2026, 3, 12),
      authorizedBy: "Ana Compras",
      deliveredAt: brt(2026, 3, 25),
      receivedBy: "João (almoxarifado)",
      invoiceNumber: "NF 2031",
    });

    // Voltar de entregue para autorizada desfaz a entrega.
    await buyer.mutation(api.purchaseOrders.setStatus, { purchaseOrderId, status: "delivered" });
    await buyer.mutation(api.purchaseOrders.setStatus, { purchaseOrderId, status: "authorized" });
    const back = await buyer.query(api.purchaseOrders.get, { purchaseOrderId });
    expect(back).toMatchObject({ status: "authorized", deliveredAt: null, receivedBy: null });
  });

  test("filas da tela de Compras: aguardando, entregas da semana e sem NF", async () => {
    const { buyer } = await seed();
    const now = brt(2026, 12, 16); // quarta-feira
    await buyer.mutation(api.purchaseOrders.upsert, { ...baseOrder, number: "26.40001CO" });
    await buyer.mutation(api.purchaseOrders.upsert, {
      ...baseOrder,
      number: "26.40002CO",
      authorizedAt: brt(2026, 12, 1),
      expectedDeliveryAt: brt(2026, 12, 18),
    });
    await buyer.mutation(api.purchaseOrders.upsert, {
      ...baseOrder,
      number: "26.40003CO",
      authorizedAt: brt(2026, 11, 1),
      deliveredAt: brt(2026, 11, 20),
    });
    const overview = await buyer.query(api.purchaseOrders.overview, { now });
    expect(overview).toEqual({
      awaitingAuthorization: 1,
      deliveriesThisWeek: 1,
      withoutInvoice: 1,
      overdueDeliveries: 0,
    });
  });
});
