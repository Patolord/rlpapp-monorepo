import { ConvexError } from "convex/values";
import { describe, expect, test, vi } from "vitest";
import { api } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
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
  const director = await withUser(t, { clerkId: "dir_1", name: "Diretor", roles: ["director"] });
  // Compras com o ajuste individual para autorizar OCs.
  const approver = await withUser(t, {
    clerkId: "approver_1",
    name: "Bruno Gerente",
    roles: ["compras"],
    permissionGrants: ["compras.autorizar"],
  });
  return { t, ids, buyer, engineer, admin, director, approver };
}

async function rejection(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error("esperava uma recusa");
}

function expectAuthorizeForbidden(error: unknown, number: string) {
  expect(error).toBeInstanceOf(ConvexError);
  expect((error as ConvexError<{ code: string; message: string; permission?: string }>).data).toEqual({
    code: "FORBIDDEN",
    message: `Seu usuário não pode autorizar ordens de compra (OC ${number}). Peça a quem tem a permissão "Autorizar ordens de compra".`,
    permission: "compras.autorizar",
  });
}

// convex-test não grava contentType ao armazenar; simula o metadado que o
// backend real registra a partir do header Content-Type do upload.
async function storePdf(t: Awaited<ReturnType<typeof seed>>["t"]): Promise<Id<"_storage">> {
  return await t.run(async (ctx) => {
    const storageId = await ctx.storage.store(
      new Blob(["%PDF-1.4 teste"], { type: "application/pdf" })
    );
    await ctx.db.patch(
      "_storage" as never,
      storageId as never,
      { contentType: "application/pdf" } as never
    );
    return storageId;
  });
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
    expect(list.orders).toHaveLength(2);
    expect(list.complete).toBe(true);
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
    const { buyer, approver } = await seed();
    const { purchaseOrderId } = await buyer.mutation(api.purchaseOrders.upsert, baseOrder);
    await approver.mutation(api.purchaseOrders.setStatus, { purchaseOrderId, status: "authorized" });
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
    expect(
      (await engineer.query(api.purchaseOrders.list, { projectId: ids.p1779 })).orders
    ).toHaveLength(1);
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
    expect((await buyer.query(api.purchaseOrders.list, { number: "25.35572CO" })).orders).toEqual(
      []
    );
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
    const { buyer, approver } = await seed();
    const { purchaseOrderId } = await buyer.mutation(api.purchaseOrders.upsert, baseOrder);
    await expect(
      buyer.mutation(api.purchaseOrders.setStatus, { purchaseOrderId, status: "delivered" })
    ).rejects.toThrow(/não pode ir para .{1,2}Entregue/);

    await approver.mutation(api.purchaseOrders.setStatus, {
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
      authorizedBy: "Bruno Gerente",
      deliveredAt: brt(2026, 3, 25),
      receivedBy: "João (almoxarifado)",
      invoiceNumber: "NF 2031",
    });

    // Voltar de entregue para autorizada desfaz a entrega (não é autorizar de
    // novo: quem não autoriza também pode).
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
      incomplete: [],
    });
  });
});

describe("purchaseOrders: disciplina da lista", () => {
  const order2027 = {
    projectLegacyNumber: 1779,
    supplierNameRaw: "Dufrio",
    amountCents: 100_000,
    issuedAt: brt(2027, 1, 4),
  };

  test("grava a chave, seja qual for o jeito de escrever, e recusa o que não está na lista", async () => {
    const { buyer } = await seed();
    const { purchaseOrderId } = await buyer.mutation(api.purchaseOrders.create, {
      ...order2027,
      number: "27.40001CO",
      discipline: "Exaustão Mec.",
    });
    const order = await buyer.query(api.purchaseOrders.get, { purchaseOrderId });
    expect(order?.discipline).toBe("exhaust");
    await expect(
      buyer.mutation(api.purchaseOrders.update, { purchaseOrderId, discipline: "Dutos" })
    ).rejects.toThrow(/Dutos.* não está na lista: use .*AC com equipamentos/);
    await expect(
      buyer.mutation(api.purchaseOrders.update, { purchaseOrderId, discipline: null })
    ).rejects.toThrow(/Informe a disciplina da OC 27.40001CO/);
  });

  test("a partir de 2027, sem disciplina a OC fica em rascunho", async () => {
    const { buyer } = await seed();
    await expect(
      buyer.mutation(api.purchaseOrders.create, { ...order2027, number: "27.40002CO" })
    ).rejects.toThrow(/Informe a disciplina/);
    const { purchaseOrderId } = await buyer.mutation(api.purchaseOrders.create, {
      ...order2027,
      number: "27.40002CO",
      status: "draft",
    });
    const send = { purchaseOrderId, status: "awaiting_authorization" as const };
    await expect(buyer.mutation(api.purchaseOrders.setStatus, send)).rejects.toThrow(
      /Informe a disciplina/
    );
    await buyer.mutation(api.purchaseOrders.update, { purchaseOrderId, discipline: "ac_infra" });
    await buyer.mutation(api.purchaseOrders.setStatus, send);
  });

  test("a carga da planilha entra sem disciplina ou com o texto que ela tiver", async () => {
    const { buyer } = await seed();
    const { discipline: _discipline, ...without } = baseOrder;
    const results = await buyer.mutation(api.purchaseOrders.bulkUpsert, {
      items: [without, { ...baseOrder, number: "26.37839CO", discipline: "Dutos" }],
    });
    expect(results.map((result) => result.outcome)).toEqual(["created", "created"]);
    const list = await buyer.query(api.purchaseOrders.list, { number: "26.37839CO" });
    expect(list.orders[0]?.discipline).toBe("Dutos");
  });
});

describe("purchaseOrders: correções da revisão", () => {
  test("desfazer o faturamento apaga a NF e uma edição comum não volta a faturar", async () => {
    const { buyer } = await seed();
    const { purchaseOrderId } = await buyer.mutation(api.purchaseOrders.upsert, {
      ...baseOrder,
      deliveredAt: brt(2026, 3, 25),
      invoiceNumber: "2031",
    });
    await buyer.mutation(api.purchaseOrders.setStatus, { purchaseOrderId, status: "delivered" });
    await buyer.mutation(api.purchaseOrders.update, { purchaseOrderId, notes: "Conferida" });
    const order = await buyer.query(api.purchaseOrders.get, { purchaseOrderId });
    expect(order).toMatchObject({ status: "delivered", invoiceNumber: null });

    // Cancelada e reaberta: recomeça como rascunho, sem os passos anteriores.
    await buyer.mutation(api.purchaseOrders.setStatus, { purchaseOrderId, status: "cancelled" });
    await buyer.mutation(api.purchaseOrders.setStatus, { purchaseOrderId, status: "draft" });
    await buyer.mutation(api.purchaseOrders.update, { purchaseOrderId, notes: "Reaberta" });
    const reopened = await buyer.query(api.purchaseOrders.get, { purchaseOrderId });
    expect(reopened).toMatchObject({ status: "draft", deliveredAt: null, authorizedAt: null });
  });

  test("status informado numa recarga não faz a OC voltar; numa OC nova vale", async () => {
    const { buyer } = await seed();
    const created = await buyer.mutation(api.purchaseOrders.upsert, {
      ...baseOrder,
      status: "delivered",
      deliveredAt: brt(2026, 3, 25),
    });
    expect(created.created).toBe(true);
    const reload = await buyer.mutation(api.purchaseOrders.upsert, {
      ...baseOrder,
      status: "authorized",
    });
    expect(reload.warnings).toEqual([
      'Status "Autorizada" ignorado: a OC 26.37838CO já está "Entregue". Para voltar, use purchaseOrders:setStatus',
    ]);
    const order = await buyer.query(api.purchaseOrders.get, {
      purchaseOrderId: created.purchaseOrderId,
    });
    expect(order?.status).toBe("delivered");
  });

  test("trocar o fornecedor cadastrado por um nome solto apaga o cadastro da OC", async () => {
    const { buyer, ids } = await seed();
    const { purchaseOrderId } = await buyer.mutation(api.purchaseOrders.upsert, baseOrder);
    await buyer.mutation(api.purchaseOrders.update, {
      purchaseOrderId,
      supplierId: null,
      supplierNameRaw: "Refrigeração Sul",
    });
    const order = await buyer.query(api.purchaseOrders.get, { purchaseOrderId });
    expect(order).toMatchObject({
      supplierId: null,
      supplierNameRaw: "Refrigeração Sul",
      supplierName: "Refrigeração Sul",
    });
    await buyer.mutation(api.purchaseOrders.update, { purchaseOrderId, supplierId: ids.dufrio });
    const back = await buyer.query(api.purchaseOrders.get, { purchaseOrderId });
    expect(back).toMatchObject({ supplierId: ids.dufrio, supplierNameRaw: null });
  });

  test("reemissão: recusa ciclo e a substituta em rascunho não tira a original do total", async () => {
    const { buyer, ids } = await seed();
    const a = await buyer.mutation(api.purchaseOrders.upsert, {
      ...baseOrder,
      authorizedAt: brt(2026, 3, 11),
    });
    const b = await buyer.mutation(api.purchaseOrders.create, {
      ...baseOrder,
      number: "26.37900CO",
      status: "draft",
      supersedesId: a.purchaseOrderId,
    });
    const summary = await buyer.query(api.purchaseOrders.projectSummary, { projectId: ids.p1779 });
    expect(summary.purchasedRlpCents).toBe(1_250_000);

    await expect(
      buyer.mutation(api.purchaseOrders.update, {
        purchaseOrderId: a.purchaseOrderId,
        supersedesId: b.purchaseOrderId,
      })
    ).rejects.toThrow(/fecharia um ciclo/);
  });

  test("número de obra repetido exige projectId", async () => {
    const { t, buyer, ids } = await seed();
    await t.run(async (ctx) => {
      await ctx.db.insert("projects", {
        name: "Outra 1779",
        slug: "outra-1779",
        customerId: ids.customerId,
        legacyNumber: 1779,
        floors: [],
        createdAt: brt(2025, 1, 1),
      });
    });
    await expect(buyer.mutation(api.purchaseOrders.upsert, baseOrder)).rejects.toThrow(
      /mais de uma obra com o número 1779/
    );
  });

  test("o próximo número sai da maior sequência, não do último ano", async () => {
    const { buyer } = await seed();
    await buyer.mutation(api.purchaseOrders.upsert, {
      ...baseOrder,
      number: "25.39000CO",
      issuedAt: brt(2025, 11, 10),
    });
    await buyer.mutation(api.purchaseOrders.upsert, { ...baseOrder, number: "26.38000CO" });
    const created = await buyer.mutation(api.purchaseOrders.create, {
      ...baseOrder,
      number: undefined,
      issuedAt: Date.now(),
    });
    expect(created.number).toMatch(/^\d{2}\.39001CO$/);
  });

  test("o PDF usado por duas OCs fica no storage até a última deixar de usá-lo", async () => {
    const { t, buyer } = await seed();
    const storageId = await storePdf(t);
    const a = await buyer.mutation(api.purchaseOrders.upsert, baseOrder);
    const b = await buyer.mutation(api.purchaseOrders.create, {
      ...baseOrder,
      number: "26.37901CO",
      status: "draft",
    });
    for (const id of [a.purchaseOrderId, b.purchaseOrderId]) {
      await buyer.mutation(api.purchaseOrders.setPdf, { purchaseOrderId: id, storageId });
    }
    const stored = () => t.run((ctx) => ctx.db.system.get("_storage", storageId));

    await buyer.mutation(api.purchaseOrders.remove, { purchaseOrderId: b.purchaseOrderId });
    expect(await stored()).not.toBeNull();
    await buyer.mutation(api.purchaseOrders.setPdf, {
      purchaseOrderId: a.purchaseOrderId,
      storageId: null,
    });
    expect(await stored()).toBeNull();
  });

  test("o arquivo de um documento da obra não vira PDF de OC", async () => {
    const { t, buyer, ids } = await seed();
    const storageId = await t.run(async (ctx) => {
      const id = await ctx.storage.store(new Blob(["%PDF-1.4"], { type: "application/pdf" }));
      await ctx.db.patch("_storage" as never, id as never, { contentType: "application/pdf" } as never);
      const uploader = await ctx.db.query("users").first();
      await ctx.db.insert("projectDocuments", {
        projectId: ids.p1779,
        storageId: id,
        name: "Planta baixa",
        contentType: "application/pdf",
        sizeBytes: 8,
        technicianAccess: "none",
        uploadedByUserId: uploader!._id,
        createdAt: brt(2026, 3, 1),
      });
      return id;
    });
    const { purchaseOrderId } = await buyer.mutation(api.purchaseOrders.upsert, baseOrder);
    await expect(
      buyer.mutation(api.purchaseOrders.setPdf, { purchaseOrderId, storageId })
    ).rejects.toThrow(/documento .{1,2}Planta baixa.{1,2} da obra/);
  });
});

describe("purchaseOrders: autorizar exige compras.autorizar", () => {
  test("setStatus: compras emite e envia, mas não autoriza; quem tem a permissão autoriza", async () => {
    const { buyer, approver, admin, director } = await seed();
    const { purchaseOrderId } = await buyer.mutation(api.purchaseOrders.upsert, baseOrder);
    expectAuthorizeForbidden(
      await rejection(
        buyer.mutation(api.purchaseOrders.setStatus, { purchaseOrderId, status: "authorized" })
      ),
      "26.37838CO"
    );
    expect((await buyer.query(api.purchaseOrders.get, { purchaseOrderId }))?.status).toBe(
      "awaiting_authorization"
    );
    // Voltar para rascunho e desfazer a autorização continuam com compras.write.
    await buyer.mutation(api.purchaseOrders.setStatus, { purchaseOrderId, status: "draft" });
    await buyer.mutation(api.purchaseOrders.setStatus, {
      purchaseOrderId,
      status: "awaiting_authorization",
    });
    await approver.mutation(api.purchaseOrders.setStatus, { purchaseOrderId, status: "authorized" });
    await buyer.mutation(api.purchaseOrders.setStatus, {
      purchaseOrderId,
      status: "awaiting_authorization",
    });
    // Administração não autoriza sem ajuste individual; a diretoria autoriza.
    expectAuthorizeForbidden(
      await rejection(
        admin.mutation(api.purchaseOrders.setStatus, { purchaseOrderId, status: "authorized" })
      ),
      "26.37838CO"
    );
    await director.mutation(api.purchaseOrders.setStatus, { purchaseOrderId, status: "authorized" });
    expect(await buyer.query(api.purchaseOrders.get, { purchaseOrderId })).toMatchObject({
      status: "authorized",
      authorizedBy: "Diretor",
    });
  });

  test("create e update: lançar ou trocar a autorização pede a permissão", async () => {
    const { buyer, approver } = await seed();
    expectAuthorizeForbidden(
      await rejection(
        buyer.mutation(api.purchaseOrders.create, { ...baseOrder, authorizedAt: brt(2026, 3, 11) })
      ),
      "26.37838CO"
    );
    expectAuthorizeForbidden(
      await rejection(
        buyer.mutation(api.purchaseOrders.create, { ...baseOrder, status: "authorized" })
      ),
      "26.37838CO"
    );
    const { purchaseOrderId } = await buyer.mutation(api.purchaseOrders.create, baseOrder);
    expectAuthorizeForbidden(
      await rejection(
        buyer.mutation(api.purchaseOrders.update, {
          purchaseOrderId,
          authorizedAt: brt(2026, 3, 11),
          authorizedBy: "Rodrigo",
        })
      ),
      "26.37838CO"
    );
    await approver.mutation(api.purchaseOrders.update, {
      purchaseOrderId,
      authorizedAt: brt(2026, 3, 11),
      authorizedBy: "Rodrigo",
    });
    // Já autorizada: editar outros campos não pede a permissão; trocar quem
    // autorizou pede.
    await buyer.mutation(api.purchaseOrders.update, { purchaseOrderId, notes: "Entrega parcial" });
    expectAuthorizeForbidden(
      await rejection(
        buyer.mutation(api.purchaseOrders.update, { purchaseOrderId, authorizedBy: "Ana Compras" })
      ),
      "26.37838CO"
    );
    expect(await buyer.query(api.purchaseOrders.get, { purchaseOrderId })).toMatchObject({
      status: "authorized",
      authorizedBy: "Rodrigo",
      notes: "Entrega parcial",
    });
  });

  test("OC autorizada: mudar valor, fornecedor ou obra pede a permissão", async () => {
    const { t, buyer, approver } = await seed();
    const { purchaseOrderId } = await buyer.mutation(api.purchaseOrders.create, baseOrder);
    // Antes de autorizar, compras corrige à vontade.
    await buyer.mutation(api.purchaseOrders.update, { purchaseOrderId, amountCents: 111_00 });
    await approver.mutation(api.purchaseOrders.setStatus, { purchaseOrderId, status: "authorized" });
    const otherProjectId = await t.run(async (ctx) => {
      const order = (await ctx.db.get("purchaseOrders", purchaseOrderId))!;
      const { _id, _creationTime, ...project } = (await ctx.db.get("projects", order.projectId))!;
      return await ctx.db.insert("projects", {
        ...project,
        name: "Outra obra",
        slug: "outra-obra",
        legacyNumber: 9999,
      });
    });
    for (const change of [
      { amountCents: 999_00 },
      { supplierNameRaw: "Outro Fornecedor" },
      { projectId: otherProjectId },
    ]) {
      await expect(
        buyer.mutation(api.purchaseOrders.update, { purchaseOrderId, ...change })
      ).rejects.toThrow(/já está autorizada: mudar o valor, o fornecedor ou a obra/);
    }
    // Reenviar o mesmo valor (o formulário manda todos os campos) não conta como mudança.
    await buyer.mutation(api.purchaseOrders.update, {
      purchaseOrderId,
      amountCents: 111_00,
      notes: "Entrega parcial",
    });
    await approver.mutation(api.purchaseOrders.update, { purchaseOrderId, amountCents: 222_00 });
    // Sem a permissão: devolve, edita e pede de novo.
    await buyer.mutation(api.purchaseOrders.setStatus, {
      purchaseOrderId,
      status: "awaiting_authorization",
    });
    await buyer.mutation(api.purchaseOrders.update, { purchaseOrderId, amountCents: 333_00 });
    expect(await buyer.query(api.purchaseOrders.get, { purchaseOrderId })).toMatchObject({
      status: "awaiting_authorization",
      amountCents: 333_00,
    });
  });

  test("OC carregada como histórica não passa para depois do corte ainda autorizada", async () => {
    const { buyer, approver } = await seed();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(brt(2027, 1, 10));
    try {
      const { purchaseOrderId } = await buyer.mutation(api.purchaseOrders.upsert, {
        ...baseOrder,
        status: "authorized",
      });
      const move = { purchaseOrderId, number: "27.00002CO", issuedAt: brt(2027, 1, 5) };
      expectAuthorizeForbidden(
        await rejection(buyer.mutation(api.purchaseOrders.update, move)),
        "27.00002CO"
      );
      await approver.mutation(api.purchaseOrders.update, move);
    } finally {
      vi.useRealTimers();
    }
  });

  test("carga da planilha: OC de antes da data de corte entra já autorizada; depois, não", async () => {
    const { buyer, approver } = await seed();
    const historical = await buyer.mutation(api.purchaseOrders.upsert, {
      ...baseOrder,
      authorizedAt: brt(2026, 3, 11),
      authorizedBy: "Rodrigo",
    });
    expect(
      (await buyer.query(api.purchaseOrders.get, { purchaseOrderId: historical.purchaseOrderId }))
        ?.status
    ).toBe("authorized");
    const results = await buyer.mutation(api.purchaseOrders.bulkUpsert, {
      items: [
        { ...baseOrder, number: "25.35571CO", issuedAt: brt(2025, 8, 1), authorizedAt: brt(2025, 8, 2) },
        { ...baseOrder, number: "25.35573CO", issuedAt: brt(2025, 8, 3), status: "authorized" },
      ],
    });
    expect(results.map((r) => r.outcome)).toEqual(["created", "created"]);

    // Emitida depois da data de corte: a OC nasce no app e passa por quem autoriza.
    const after = {
      ...baseOrder,
      number: "27.00001CO",
      issuedAt: brt(2027, 1, 5),
      authorizedAt: brt(2027, 1, 6),
    };
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(brt(2027, 1, 10));
    try {
      expectAuthorizeForbidden(
        await rejection(buyer.mutation(api.purchaseOrders.upsert, after)),
        "27.00001CO"
      );
      const created = await approver.mutation(api.purchaseOrders.upsert, after);
      expect(created.created).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("purchaseOrders: PDF enviado e não anexado", () => {
  test("discardPdfUpload apaga o upload órfão e nunca o PDF de uma OC", async () => {
    const { t, buyer, engineer } = await seed();
    const { purchaseOrderId } = await buyer.mutation(api.purchaseOrders.upsert, baseOrder);

    const attached = await storePdf(t);
    await buyer.mutation(api.purchaseOrders.setPdf, { purchaseOrderId, storageId: attached });
    await expect(
      buyer.mutation(api.purchaseOrders.discardPdfUpload, { storageId: attached })
    ).rejects.toThrow(/PDF da OC 26.37838CO/);
    expect(await t.run((ctx) => ctx.db.system.get("_storage", attached))).not.toBeNull();

    const orphan = await storePdf(t);
    await expect(
      engineer.mutation(api.purchaseOrders.discardPdfUpload, { storageId: orphan })
    ).rejects.toThrow(/ordens de compra/);
    await buyer.mutation(api.purchaseOrders.discardPdfUpload, { storageId: orphan });
    expect(await t.run((ctx) => ctx.db.system.get("_storage", orphan))).toBeNull();
    // Já apagado: nada a fazer.
    await buyer.mutation(api.purchaseOrders.discardPdfUpload, { storageId: orphan });
  });

  test("discardPdfUpload recusa um arquivo antigo", async () => {
    const { t, buyer } = await seed();
    const old = await storePdf(t);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 2 * 24 * 60 * 60 * 1000);
    try {
      await expect(
        buyer.mutation(api.purchaseOrders.discardPdfUpload, { storageId: old })
      ).rejects.toThrow(/enviado agora/);
    } finally {
      vi.useRealTimers();
    }
    expect(await t.run((ctx) => ctx.db.system.get("_storage", old))).not.toBeNull();
  });
});

describe("purchaseOrders: obras para emitir OC", () => {
  test("projectOptions traz as obras abertas, da de número mais alto, sem as arquivadas", async () => {
    const { t, buyer, ids } = await seed();
    await t.run(async (ctx) => {
      await ctx.db.insert("projects", {
        name: "Obra arquivada pelo status",
        legacyNumber: 1650,
        status: "archived",
        client: "Cliente avulso",
        floors: [],
        createdAt: brt(2025, 1, 1),
      });
      await ctx.db.insert("projects", {
        name: "Obra sem número",
        client: "  Cliente avulso  ",
        floors: [],
        createdAt: brt(2025, 1, 1),
      });
    });
    const options = await buyer.query(api.purchaseOrders.projectOptions, {});
    expect(options).toEqual([
      {
        _id: ids.p1779,
        name: "Obra 1779",
        legacyNumber: 1779,
        slug: "obra-1779",
        customerName: "Construtora Alfa",
      },
      {
        _id: ids.p1766,
        name: "Obra 1766",
        legacyNumber: 1766,
        slug: "obra-1766",
        customerName: "Construtora Alfa",
      },
      expect.objectContaining({
        name: "Obra sem número",
        legacyNumber: null,
        slug: null,
        customerName: "Cliente avulso",
      }),
    ]);
  });

  test("abre com compras.read sem obras.read, e com contratos.read; recusa quem não lê OCs", async () => {
    const { t, buyer, engineer } = await seed();
    // Compras não lê obras: a lista de obras é recusada, o seletor da OC não.
    await expect(buyer.query(api.projects.list, {})).rejects.toThrow();
    expect(await buyer.query(api.purchaseOrders.projectOptions, {})).toHaveLength(2);
    expect(await engineer.query(api.purchaseOrders.projectOptions, {})).toHaveLength(2);

    const stock = await withUser(t, { clerkId: "stock_1", roles: ["estoque"] });
    await expect(stock.query(api.purchaseOrders.projectOptions, {})).rejects.toThrow(
      /ordens de compra|compras/i
    );
  });
});

describe("purchaseOrders: terceira revisão", () => {
  async function pdfInStorage(t: Awaited<ReturnType<typeof seed>>["t"]) {
    return await t.run(async (ctx) => {
      const id = await ctx.storage.store(new Blob(["%PDF-1.4"], { type: "application/pdf" }));
      await ctx.db.patch("_storage" as never, id as never, { contentType: "application/pdf" } as never);
      return id;
    });
  }

  async function workspace(t: Awaited<ReturnType<typeof seed>>["t"]) {
    return await t.run(async (ctx) => {
      const user = (await ctx.db.query("users").first())!;
      return await ctx.db.insert("takeoffWorkspaces", {
        name: "Levantamento",
        client: "",
        site: "",
        proposalNumber: "",
        estimator: "",
        system: "VRF",
        externalId: "ws-1",
        drawingCount: 0,
        itemCount: 0,
        revision: 1,
        createdAt: brt(2026, 3, 1),
        createdByUserId: user._id,
        updatedAt: brt(2026, 3, 1),
        updatedByUserId: user._id,
      });
    });
  }

  test("a planta de um levantamento não vira PDF de OC, nem o PDF da OC vira planta", async () => {
    const { t, buyer, admin } = await seed();
    const workspaceId = await workspace(t);
    const plan = await pdfInStorage(t);
    await admin.mutation(api.takeoffWorkspaces.registerPdf, {
      workspaceId,
      storageId: plan,
      fileName: "terreo.pdf",
    });
    const { purchaseOrderId } = await buyer.mutation(api.purchaseOrders.upsert, baseOrder);
    await expect(
      buyer.mutation(api.purchaseOrders.setPdf, { purchaseOrderId, storageId: plan })
    ).rejects.toThrow(/planta .{1,2}terreo\.pdf.{1,2} de um levantamento/);
    // Descartar "upload órfão" também não apaga a planta.
    await expect(
      buyer.mutation(api.purchaseOrders.discardPdfUpload, { storageId: plan })
    ).rejects.toThrow(/planta .{1,2}terreo\.pdf.{1,2} de um levantamento/);

    const ocPdf = await pdfInStorage(t);
    await buyer.mutation(api.purchaseOrders.setPdf, { purchaseOrderId, storageId: ocPdf });
    await expect(
      admin.mutation(api.takeoffWorkspaces.registerPdf, {
        workspaceId,
        storageId: ocPdf,
        fileName: "oc.pdf",
      })
    ).rejects.toThrow(/PDF da OC 26\.37838CO/);
  });

  test("uma substituta em rascunho não marca a original como reemitida", async () => {
    const { buyer } = await seed();
    const original = await buyer.mutation(api.purchaseOrders.upsert, baseOrder);
    const replacement = await buyer.mutation(api.purchaseOrders.upsert, {
      ...baseOrder,
      number: "26.37839CO",
      status: "draft",
      supersedesId: original.purchaseOrderId,
    });
    const get = async () =>
      (await buyer.query(api.purchaseOrders.get, { purchaseOrderId: original.purchaseOrderId }))
        ?.supersededById;
    expect(await get()).toBeNull();
    await buyer.mutation(api.purchaseOrders.setStatus, {
      purchaseOrderId: replacement.purchaseOrderId,
      status: "awaiting_authorization",
    });
    expect(await get()).toBe(replacement.purchaseOrderId);
  });

  test("a fila de atrasadas lê só as vencidas, não as autorizadas com entrega futura", async () => {
    const { buyer } = await seed();
    const now = brt(2026, 6, 1);
    for (let i = 0; i < 3; i++) {
      await buyer.mutation(api.purchaseOrders.upsert, {
        ...baseOrder,
        number: `26.3800${i}CO`,
        authorizedAt: brt(2026, 3, 11),
        expectedDeliveryAt: brt(2026, 7, 1),
      });
    }
    await buyer.mutation(api.purchaseOrders.upsert, {
      ...baseOrder,
      number: "26.38010CO",
      authorizedAt: brt(2026, 3, 11),
      expectedDeliveryAt: brt(2026, 5, 1),
    });
    const overdue = await buyer.query(api.purchaseOrders.list, { view: "overdue_delivery", now });
    expect(overdue.orders.map((order) => order.number)).toEqual(["26.38010CO"]);
    expect(overdue.complete).toBe(true);
    expect((await buyer.query(api.purchaseOrders.overview, { now })).overdueDeliveries).toBe(1);
  });

  test("a entrega só atrasa no dia seguinte ao previsto, na fila, na contagem e na conferência", async () => {
    const { buyer } = await seed();
    await buyer.mutation(api.purchaseOrders.upsert, {
      ...baseOrder,
      authorizedAt: brt(2026, 3, 11),
      expectedDeliveryAt: Date.parse("2026-05-04T12:00:00Z"),
    });
    const overdueAt = async (label: string) => {
      const now = Date.parse(label);
      const list = await buyer.query(api.purchaseOrders.list, { view: "overdue_delivery", now });
      const overview = await buyer.query(api.purchaseOrders.overview, { now });
      const check = await buyer.query(api.purchaseOrders.reconciliation, { now });
      return [list.orders.length, overview.overdueDeliveries, check.overdueDeliveries.length];
    };

    expect(await overdueAt("2026-05-04T09:30:00-03:00")).toEqual([0, 0, 0]);
    expect(await overdueAt("2026-05-04T23:30:00-03:00")).toEqual([0, 0, 0]);
    expect(await overdueAt("2026-05-05T00:30:00-03:00")).toEqual([1, 1, 1]);
  });

  test("uma OC aceita até 20 substitutas, e a reemitida é achada entre elas", async () => {
    const { buyer } = await seed();
    const original = await buyer.mutation(api.purchaseOrders.upsert, baseOrder);
    const drafts = [];
    for (let i = 0; i < 19; i++) {
      drafts.push(await buyer.mutation(api.purchaseOrders.upsert, {
        ...baseOrder,
        number: `26.381${String(i).padStart(2, "0")}CO`,
        status: "draft",
        supersedesId: original.purchaseOrderId,
      }));
    }
    const issued = await buyer.mutation(api.purchaseOrders.upsert, {
      ...baseOrder,
      number: "26.38199CO",
      supersedesId: original.purchaseOrderId,
    });
    expect(
      (await buyer.query(api.purchaseOrders.get, { purchaseOrderId: original.purchaseOrderId }))
        ?.supersededById
    ).toBe(issued.purchaseOrderId);
    await expect(
      buyer.mutation(api.purchaseOrders.upsert, {
        ...baseOrder,
        number: "26.38200CO",
        status: "draft",
        supersedesId: original.purchaseOrderId,
      })
    ).rejects.toThrow(/já tem 20 substitutas/);
    // Tirar a referência de uma libera a vaga (cancelar não libera).
    await buyer.mutation(api.purchaseOrders.update, {
      purchaseOrderId: drafts[0]!.purchaseOrderId,
      supersedesId: null,
    });
    await buyer.mutation(api.purchaseOrders.upsert, {
      ...baseOrder,
      number: "26.38200CO",
      status: "draft",
      supersedesId: original.purchaseOrderId,
    });
    // Reenviar a 20ª (já substituta) não esbarra no teto.
    await buyer.mutation(api.purchaseOrders.upsert, {
      ...baseOrder,
      number: "26.38199CO",
      supersedesId: original.purchaseOrderId,
    });
  });

  test("list avisa quando a busca para no limite de leitura", async () => {
    const { t, buyer, ids } = await seed();
    await t.run(async (ctx) => {
      const user = (await ctx.db.query("users").first())!;
      for (let i = 0; i < 4001; i++) {
        await ctx.db.insert("purchaseOrders", {
          number: `26.${String(40000 + i)}CO`,
          sequence: 40000 + i,
          projectId: ids.p1779,
          supplierNameRaw: "Dufrio",
          amountCents: 100,
          billing: "rlp",
          deliveryLocation: "obra",
          status: "awaiting_authorization",
          issuedAt: brt(2026, 3, 10) + i,
          createdAt: brt(2026, 3, 10),
          createdByUserId: user._id,
        } as never);
      }
    });
    const result = await buyer.query(api.purchaseOrders.list, {
      projectId: ids.p1779,
      view: "overdue_delivery",
      now: brt(2026, 6, 1),
    });
    expect(result).toEqual({ orders: [], complete: false });
  });
});

describe("purchaseOrders: quarta revisão", () => {
  async function pdfInStorage(t: Awaited<ReturnType<typeof seed>>["t"]) {
    return await t.run(async (ctx) => {
      const id = await ctx.storage.store(new Blob(["%PDF-1.4"], { type: "application/pdf" }));
      await ctx.db.patch("_storage" as never, id as never, { contentType: "application/pdf" } as never);
      return id;
    });
  }

  test("o PDF da OC não vira arquivo de levantamento, nem o arquivo de levantamento vira PDF", async () => {
    const { t, buyer, admin } = await seed();
    const { purchaseOrderId } = await buyer.mutation(api.purchaseOrders.upsert, baseOrder);
    const ocPdf = await pdfInStorage(t);
    await buyer.mutation(api.purchaseOrders.setPdf, { purchaseOrderId, storageId: ocPdf });
    await expect(
      admin.mutation(api.takeoffWorkspaces.create, { name: "Lev", projectStorageId: ocPdf })
    ).rejects.toThrow(/PDF da OC 26\.37838CO: envie o arquivo do levantamento à parte/);

    const projectFile = await pdfInStorage(t);
    await admin.mutation(api.takeoffWorkspaces.create, { name: "Lev", projectStorageId: projectFile });
    await expect(
      buyer.mutation(api.purchaseOrders.setPdf, { purchaseOrderId, storageId: projectFile })
    ).rejects.toThrow(/arquivo do levantamento .{1,2}Lev/);
  });

  test("a reemissão fica na obra da OC original, também ao mudar de obra", async () => {
    const { buyer, ids } = await seed();
    const original = await buyer.mutation(api.purchaseOrders.upsert, baseOrder);
    await expect(
      buyer.mutation(api.purchaseOrders.upsert, {
        ...baseOrder,
        number: "26.37900CO",
        projectLegacyNumber: 1766,
        supersedesId: original.purchaseOrderId,
      })
    ).rejects.toThrow(/é de outra obra/);

    const replacement = await buyer.mutation(api.purchaseOrders.upsert, {
      ...baseOrder,
      number: "26.37900CO",
      supersedesId: original.purchaseOrderId,
    });
    await expect(
      buyer.mutation(api.purchaseOrders.update, {
        purchaseOrderId: original.purchaseOrderId,
        projectId: ids.p1766,
      })
    ).rejects.toThrow(/26\.37900CO é reemissão desta/);
    await expect(
      buyer.mutation(api.purchaseOrders.update, {
        purchaseOrderId: replacement.purchaseOrderId,
        projectId: ids.p1766,
      })
    ).rejects.toThrow(/é de outra obra/);
  });

  test("a cadeia de reemissões longa demais é recusada já na criação", async () => {
    const { buyer } = await seed();
    let previous = (await buyer.mutation(api.purchaseOrders.upsert, baseOrder)).purchaseOrderId;
    for (let i = 1; i <= 50; i++) {
      previous = (
        await buyer.mutation(api.purchaseOrders.upsert, {
          ...baseOrder,
          number: `26.${String(38000 + i)}CO`,
          supersedesId: previous,
        })
      ).purchaseOrderId;
    }
    await expect(
      buyer.mutation(api.purchaseOrders.upsert, {
        ...baseOrder,
        number: "26.38100CO",
        supersedesId: previous,
      })
    ).rejects.toThrow(/cadeia de reemissões desta OC é longa demais/);
    // A última da cadeia aceita continua editável.
    await buyer.mutation(api.purchaseOrders.update, {
      purchaseOrderId: previous,
      notes: "conferida",
    });
  });

  test("a carga em lote não muda a OC de 2027 mesmo quando o item traz uma data anterior", async () => {
    const { t, buyer, ids } = await seed();
    await t.run(async (ctx) => {
      const user = (await ctx.db.query("users").first())!;
      await ctx.db.insert("purchaseOrders", {
        number: "27.00001CO",
        sequence: 1,
        projectId: ids.p1779,
        supplierNameRaw: "Dufrio",
        amountCents: 100,
        billing: "rlp",
        deliveryLocation: "obra",
        status: "awaiting_authorization",
        issuedAt: brt(2027, 1, 5),
        createdAt: brt(2027, 1, 5),
        createdByUserId: user._id,
      } as never);
    });
    const [result] = await buyer.mutation(api.purchaseOrders.bulkUpsert, {
      items: [{ ...baseOrder, number: "27.00001CO", notes: "da planilha" }],
    });
    expect(result).toMatchObject({ outcome: "error" });
    expect(result!.message).toMatch(/A partir de 01\/01\/2027 a OC nasce no app/);
  });
});
