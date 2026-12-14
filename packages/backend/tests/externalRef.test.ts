import { describe, expect, test } from "vitest";
import { api } from "../convex/_generated/api";
import { readExternalRef } from "../convex/model/kernel/externalRef";
import { setup, withUser } from "./helpers";

// Referência externa (externalSource + externalId): o que deixa uma automação
// repetir um lançamento sem duplicar contrato, medição, proposta, fornecedor
// ou documento.

const DAY = 24 * 60 * 60 * 1000;
const T0 = Date.UTC(2026, 10, 2, 15);

async function seed() {
  const t = setup();
  const ids = await t.run(async (ctx) => {
    const customerId = await ctx.db.insert("customers", {
      name: "Construtora Alfa",
      nameNormalized: "construtora alfa",
      active: true,
      createdAt: T0,
    });
    const projectId = await ctx.db.insert("projects", {
      name: "Obra 1823",
      slug: "obra-1823",
      customerId,
      legacyNumber: 1823,
      floors: [],
      createdAt: T0,
    });
    const otherProjectId = await ctx.db.insert("projects", {
      name: "Obra 1796",
      slug: "obra-1796",
      customerId,
      legacyNumber: 1796,
      floors: [],
      createdAt: T0,
    });
    return { customerId, projectId, otherProjectId };
  });
  const admin = await withUser(t, { clerkId: "admin_1", roles: ["admin"] });
  return { t, admin, ...ids };
}

type Seeded = Awaited<ReturnType<typeof seed>>;

function contractArgs({ customerId, projectId }: Seeded, valueCents = 100_000) {
  return {
    title: "Contrato climatização",
    direction: "client_sale" as const,
    kind: "base" as const,
    projectId,
    customerId,
    serviceItems: [{ description: "Instalação VRF", valueCents }],
    externalSource: "PRC",
    externalId: "26.37475APRC",
  };
}

// convex-test não grava contentType ao armazenar; simula o metadado que o
// backend real registra a partir do header Content-Type do upload.
async function storePdf(t: Seeded["t"]) {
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

describe("readExternalRef", () => {
  test("normaliza a origem e exige o par completo", () => {
    expect(readExternalRef({})).toBeUndefined();
    expect(readExternalRef({ externalSource: " co ", externalId: " 26.37787 " })).toEqual({
      externalSource: "CO",
      externalId: "26.37787",
    });
    // Do externalId só saem os espaços das pontas: os de dentro são dele.
    expect(readExternalRef({ externalSource: "CO", externalId: " A  B " })?.externalId).toBe(
      "A  B"
    );
    expect(() => readExternalRef({ externalSource: "CO" })).toThrow("juntos");
    expect(() => readExternalRef({ externalId: "26.37787" })).toThrow("juntos");
    expect(() => readExternalRef({ externalSource: "C O", externalId: "1" })).toThrow(
      "externalSource"
    );
  });
});

describe("contratos por referência externa", () => {
  test("upsert cria uma vez e depois atualiza o mesmo contrato", async () => {
    const seeded = await seed();
    const { admin, projectId } = seeded;

    const first = await admin.mutation(api.contracts.upsert, {
      ...contractArgs(seeded),
      contractNumber: " 397/26 ",
      retentionPercent: 5,
    });
    expect(first.created).toBe(true);

    const second = await admin.mutation(api.contracts.upsert, {
      ...contractArgs(seeded, 120_000),
      // A origem é comparada sem diferenciar maiúsculas de minúsculas.
      externalSource: "prc",
      title: "Contrato climatização (revisado)",
    });
    expect(second).toEqual({ contractId: first.contractId, created: false });

    const listed = await admin.query(api.contracts.list, { projectId });
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({
      title: "Contrato climatização (revisado)",
      valueCents: 120_000,
      contractNumber: "397/26",
      retentionPercent: 5,
      externalSource: "PRC",
      externalId: "26.37475APRC",
    });
  });

  test("create recusa uma referência já usada, e update a atribui a um contrato lançado à mão", async () => {
    const seeded = await seed();
    const { admin } = seeded;
    const { externalSource, externalId, ...manual } = contractArgs(seeded);

    const manualId = await admin.mutation(api.contracts.create, manual);
    await admin.mutation(api.contracts.update, {
      contractId: manualId,
      externalSource,
      externalId,
    });

    await expect(
      admin.mutation(api.contracts.create, contractArgs(seeded))
    ).rejects.toThrow("Já existe um contrato com a origem PRC:26.37475APRC");

    const upserted = await admin.mutation(api.contracts.upsert, contractArgs(seeded));
    expect(upserted).toEqual({ contractId: manualId, created: false });
  });

  test("retenção fora de 0 a 100 é recusada", async () => {
    const seeded = await seed();
    await expect(
      seeded.admin.mutation(api.contracts.upsert, {
        ...contractArgs(seeded),
        retentionPercent: 120,
      })
    ).rejects.toThrow("entre 0 e 100");
  });
});

describe("medições por referência externa e faturamento", () => {
  async function seedContract() {
    const seeded = await seed();
    const { contractId } = await seeded.admin.mutation(
      api.contracts.upsert,
      contractArgs(seeded)
    );
    return { ...seeded, contractId };
  }

  const medicaoArgs = (contractId: Awaited<ReturnType<typeof seedContract>>["contractId"]) => ({
    contractId,
    basis: "valor_fixo" as const,
    amountCents: 30_000,
    referenceDate: T0,
    externalSource: "NF",
    externalId: "15974",
  });

  test("upsert não duplica e grava a nota, o vencimento e a retenção", async () => {
    const { admin, projectId, contractId } = await seedContract();

    const first = await admin.mutation(api.medicoes.upsertMedicao, {
      ...medicaoArgs(contractId),
      invoiceNumber: "15974",
      invoiceIssuedAt: T0,
      dueDate: T0 + 30 * DAY,
      retentionCents: 1_500,
    });
    const second = await admin.mutation(api.medicoes.upsertMedicao, {
      ...medicaoArgs(contractId),
      amountCents: 32_000,
    });
    expect(first.created).toBe(true);
    expect(second).toEqual({ medicaoId: first.medicaoId, created: false });

    const medicoes = await admin.query(api.medicoes.listMedicoes, { projectId });
    expect(medicoes).toHaveLength(1);
    expect(medicoes[0]).toMatchObject({
      sequence: 1,
      amountCents: 32_000,
      status: "rascunho",
      invoiceNumber: "15974",
      invoiceIssuedAt: T0,
      dueDate: T0 + 30 * DAY,
      retentionCents: 1_500,
      receivedAt: null,
      externalSource: "NF",
      externalId: "15974",
    });
  });

  test("depois de aprovada, upsert só atualiza o faturamento e recusa outro valor", async () => {
    const { admin, projectId, contractId } = await seedContract();
    const { medicaoId } = await admin.mutation(
      api.medicoes.upsertMedicao,
      medicaoArgs(contractId)
    );
    await admin.mutation(api.medicoes.setMedicaoStatus, { medicaoId, status: "aprovada" });
    await admin.mutation(api.medicoes.setMedicaoStatus, { medicaoId, status: "paga" });

    await admin.mutation(api.medicoes.upsertMedicao, {
      ...medicaoArgs(contractId),
      receivedAt: T0 + 28 * DAY,
      receivedCents: 28_500,
    });
    const [medicao] = await admin.query(api.medicoes.listMedicoes, { projectId });
    expect(medicao).toMatchObject({
      status: "paga",
      amountCents: 30_000,
      receivedAt: T0 + 28 * DAY,
      receivedCents: 28_500,
    });

    await expect(
      admin.mutation(api.medicoes.upsertMedicao, {
        ...medicaoArgs(contractId),
        amountCents: 31_000,
      })
    ).rejects.toThrow("volte-a para rascunho");
  });

  test("setBilling edita em qualquer status, limpa com null e recusa vencimento antes da emissão", async () => {
    const { admin, projectId, contractId } = await seedContract();
    const medicaoId = await admin.mutation(api.medicoes.createMedicao, {
      contractId,
      basis: "percentual",
      percent: 10,
      referenceDate: T0,
    });
    await admin.mutation(api.medicoes.setMedicaoStatus, { medicaoId, status: "aprovada" });

    await admin.mutation(api.medicoes.setBilling, {
      medicaoId,
      invoiceNumber: "16001",
      invoiceIssuedAt: T0,
      dueDate: T0 + 15 * DAY,
      directBillingCents: 2_000,
    });
    await admin.mutation(api.medicoes.setBilling, { medicaoId, dueDate: null });
    const [medicao] = await admin.query(api.medicoes.listMedicoes, { projectId });
    expect(medicao).toMatchObject({
      invoiceNumber: "16001",
      dueDate: null,
      directBillingCents: 2_000,
      amountCents: 10_000,
    });

    await expect(
      admin.mutation(api.medicoes.setBilling, { medicaoId, dueDate: T0 - DAY })
    ).rejects.toThrow("anterior à emissão");
    await expect(
      admin.mutation(api.medicoes.setBilling, { medicaoId, receivedCents: -1 })
    ).rejects.toThrow("não pode ser negativo");
  });

  test("vencimento no mesmo dia da emissão vale, qualquer que seja a hora gravada", async () => {
    const { admin, projectId, contractId } = await seedContract();
    const medicaoId = await admin.mutation(api.medicoes.createMedicao, {
      contractId,
      basis: "percentual",
      percent: 10,
      referenceDate: T0,
    });
    // Emissão importada pela API ao meio-dia UTC; vencimento lançado à
    // meia-noite de Brasília (03:00Z) do mesmo dia.
    const issuedAt = Date.UTC(2026, 5, 10, 12);
    const sameDayLocalMidnight = Date.UTC(2026, 5, 10, 3);
    await admin.mutation(api.medicoes.setBilling, { medicaoId, invoiceIssuedAt: issuedAt });
    await admin.mutation(api.medicoes.setBilling, { medicaoId, dueDate: sameDayLocalMidnight });
    const [medicao] = await admin.query(api.medicoes.listMedicoes, { projectId });
    expect(medicao).toMatchObject({ invoiceIssuedAt: issuedAt, dueDate: sameDayLocalMidnight });

    // A véspera continua recusada.
    await expect(
      admin.mutation(api.medicoes.setBilling, { medicaoId, dueDate: Date.UTC(2026, 5, 9, 12) })
    ).rejects.toThrow("anterior à emissão");
  });

  test("a mesma referência não entra em duas medições", async () => {
    const { admin, contractId } = await seedContract();
    await admin.mutation(api.medicoes.upsertMedicao, medicaoArgs(contractId));
    await expect(
      admin.mutation(api.medicoes.createMedicao, medicaoArgs(contractId))
    ).rejects.toThrow("Já existe uma medição com a origem NF:15974");
  });
});

describe("propostas por referência externa", () => {
  async function seedSupplier() {
    const seeded = await seed();
    const supplierId = await seeded.admin.mutation(api.suppliers.create, {
      name: "Dufrio",
    });
    return { ...seeded, supplierId };
  }

  test("upsert não regrava as linhas e corrige o cabeçalho", async () => {
    const { admin, projectId, supplierId } = await seedSupplier();
    const args = {
      supplierId,
      receivedAt: T0,
      projectId,
      source: "purchase" as const,
      lines: [
        { rawDescription: "Tubo de cobre 3/8", unitPriceCents: 4_500, quantity: 20 },
        { rawDescription: "Tubo de cobre 5/8", unitPriceCents: 7_900, quantity: 20 },
      ],
      externalSource: "CO",
      externalId: "26.37787",
    };

    const first = await admin.mutation(api.quoteProposals.upsert, args);
    const second = await admin.mutation(api.quoteProposals.upsert, {
      ...args,
      paymentTerms: "28 DDL",
    });
    expect(first.created).toBe(true);
    expect(first.priceEventIds).toHaveLength(2);
    expect(second.created).toBe(false);
    expect(second.proposalId).toBe(first.proposalId);
    expect(second.priceEventIds).toEqual(first.priceEventIds);

    const proposal = await admin.query(api.quoteProposals.get, {
      proposalId: first.proposalId,
    });
    expect(proposal?.lines).toHaveLength(2);
    expect(proposal).toMatchObject({
      paymentTerms: "28 DDL",
      externalSource: "CO",
      externalId: "26.37787",
    });
  });

  test("list filtra por obra, sozinha ou com o fornecedor", async () => {
    const { admin, projectId, otherProjectId, supplierId } = await seedSupplier();
    const otherSupplierId = await admin.mutation(api.suppliers.create, {
      name: "Frigelar",
    });
    const create = (
      project: typeof projectId,
      supplier: typeof supplierId,
      externalId: string
    ) =>
      admin.mutation(api.quoteProposals.upsert, {
        supplierId: supplier,
        receivedAt: T0,
        projectId: project,
        lines: [{ rawDescription: "Isolamento 3/8", unitPriceCents: 900 }],
        externalSource: "CO",
        externalId,
      });
    await create(projectId, supplierId, "1");
    await create(projectId, otherSupplierId, "2");
    await create(otherProjectId, supplierId, "3");

    const ofProject = await admin.query(api.quoteProposals.list, { projectId });
    expect(ofProject.map((p) => p.externalId).sort()).toEqual(["1", "2"]);

    const ofBoth = await admin.query(api.quoteProposals.list, {
      projectId,
      supplierId: otherSupplierId,
    });
    expect(ofBoth.map((p) => p.externalId)).toEqual(["2"]);

    const all = await admin.query(api.quoteProposals.list, {});
    expect(all).toHaveLength(3);
  });

  test("trocar a obra pelo upsert leva junto os preços da proposta", async () => {
    const { t, admin, projectId, otherProjectId, supplierId } = await seedSupplier();
    const args = {
      supplierId,
      receivedAt: T0,
      projectId,
      source: "purchase" as const,
      lines: [
        { rawDescription: "Tubo de cobre 3/8", unitPriceCents: 4_500, quantity: 20 },
        { rawDescription: "Tubo de cobre 5/8", unitPriceCents: 7_900, quantity: 20 },
      ],
      externalSource: "CO",
      externalId: "26.37787",
    };
    const { priceEventIds } = await admin.mutation(api.quoteProposals.upsert, args);
    // Um preço que alguém já tinha ligado a outra obra à mão fica onde está.
    const independentProjectId = await t.run(async (ctx) => {
      const id = await ctx.db.insert("projects", {
        name: "Obra 1801",
        slug: "obra-1801",
        floors: [],
        createdAt: T0,
      });
      await ctx.db.patch("priceEvents", priceEventIds[1], { projectId: id });
      return id;
    });

    await admin.mutation(api.quoteProposals.upsert, { ...args, projectId: otherProjectId });

    const idsOf = async (project: typeof projectId) =>
      (await admin.query(api.priceEvents.list, { projectId: project, now: T0 })).map(
        (event) => event._id
      );
    expect(await idsOf(projectId)).toEqual([]);
    expect(await idsOf(otherProjectId)).toEqual([priceEventIds[0]]);
    expect(await idsOf(independentProjectId)).toEqual([priceEventIds[1]]);
    const ofOther = await admin.query(api.quoteProposals.list, { projectId: otherProjectId });
    expect(ofOther.map((proposal) => proposal.externalId)).toEqual(["26.37787"]);
  });

  test("o limite da lista vale pela data de recebimento, não pela ordem de lançamento", async () => {
    const { admin, projectId, supplierId } = await seedSupplier();
    const create = (receivedAt: number, externalId: string) =>
      admin.mutation(api.quoteProposals.upsert, {
        supplierId,
        receivedAt,
        projectId,
        lines: [{ rawDescription: "Isolamento 3/8", unitPriceCents: 900 }],
        externalSource: "CO",
        externalId,
      });
    // A proposta mais nova entra antes; a mais antiga é importada depois.
    await create(T0 + DAY, "02-11");
    await create(T0, "01-11");

    const newest = async (filter: { projectId?: typeof projectId; supplierId?: typeof supplierId }) =>
      (await admin.query(api.quoteProposals.list, { ...filter, limit: 1 })).map(
        (proposal) => proposal.externalId
      );
    expect(await newest({ projectId })).toEqual(["02-11"]);
    expect(await newest({ projectId, supplierId })).toEqual(["02-11"]);
    expect(await newest({ supplierId })).toEqual(["02-11"]);
    expect(await newest({})).toEqual(["02-11"]);
  });
});

describe("fornecedores por referência externa", () => {
  test("upsert cria uma vez e depois edita o mesmo fornecedor", async () => {
    const { admin } = await seed();
    const first = await admin.mutation(api.suppliers.upsert, {
      name: "Britoar",
      externalSource: "ERP",
      externalId: "F-0042",
    });
    const second = await admin.mutation(api.suppliers.upsert, {
      name: "Britoar Climatização",
      paymentTerms: "30 DDL",
      externalSource: "ERP",
      externalId: "F-0042",
    });
    expect(first.created).toBe(true);
    expect(second).toEqual({ supplierId: first.supplierId, created: false });

    const suppliers = await admin.query(api.suppliers.list, {});
    expect(suppliers).toHaveLength(1);
    expect(suppliers[0]).toMatchObject({
      name: "Britoar Climatização",
      paymentTerms: "30 DDL",
      externalSource: "ERP",
      externalId: "F-0042",
    });

    await expect(
      admin.mutation(api.suppliers.create, {
        name: "Outro",
        externalSource: "ERP",
        externalId: "F-0042",
      })
    ).rejects.toThrow("Já existe um fornecedor com a origem ERP:F-0042");
  });
});

describe("documentos da obra por referência externa", () => {
  test("reenviar o mesmo anexo devolve o documento existente e descarta o PDF novo", async () => {
    const seeded = await seed();
    const { t, admin, projectId, otherProjectId } = seeded;
    const base = {
      projectId,
      name: "CO 26.37787",
      technicianAccess: "none" as const,
      externalSource: "CO",
      externalId: "26.37787",
    };

    const firstStorageId = await storePdf(t);
    const first = await admin.mutation(api.projectDocuments.upsert, {
      ...base,
      storageId: firstStorageId,
    });
    const secondStorageId = await storePdf(t);
    const second = await admin.mutation(api.projectDocuments.upsert, {
      ...base,
      storageId: secondStorageId,
    });
    expect(first.created).toBe(true);
    expect(second).toEqual({ documentId: first.documentId, created: false });

    const documents = await admin.query(api.projectDocuments.listByProject, {
      projectId,
    });
    expect(documents).toHaveLength(1);
    expect(documents[0]).toMatchObject({ externalSource: "CO", externalId: "26.37787" });
    const leftover = await t.run(
      async (ctx) => await ctx.db.system.get("_storage", secondStorageId)
    );
    expect(leftover).toBeNull();

    const thirdStorageId = await storePdf(t);
    await expect(
      admin.mutation(api.projectDocuments.create, { ...base, storageId: thirdStorageId })
    ).rejects.toThrow("Já existe um documento com a origem CO:26.37787");
    await expect(
      admin.mutation(api.projectDocuments.upsert, {
        ...base,
        projectId: otherProjectId,
        storageId: thirdStorageId,
      })
    ).rejects.toThrow("outra obra");
  });
});

describe("obra e equipamento", () => {
  test("observações da obra são gravadas, devolvidas e limpas com null", async () => {
    const { admin, projectId } = await seed();
    await admin.mutation(api.projects.update, {
      projectId,
      notes: "  Mesmo local físico da 1771 Lorena.  ",
    });
    const overview = await admin.query(api.projects.getOverview, { projectId });
    expect(overview?.notes).toBe("Mesmo local físico da 1771 Lorena.");
    const listed = await admin.query(api.projects.list, {});
    expect(listed.find((p) => p._id === projectId)?.notes).toBe(
      "Mesmo local físico da 1771 Lorena."
    );

    await admin.mutation(api.projects.update, { projectId, notes: null });
    expect((await admin.query(api.projects.getOverview, { projectId }))?.notes).toBeNull();
  });

  test("setStartup grava série, data, chamado e responsável do equipamento", async () => {
    const { t, admin, projectId } = await seed();
    const itemId = await admin.mutation(api.projectEquipment.createUnassigned, {
      projectId,
      kind: "condensadora",
      modelo: "ARUN160",
    });
    const responsibleId = await t.run(async (ctx) => {
      const user = await ctx.db
        .query("users")
        .withIndex("by_clerkId", (q) => q.eq("clerkId", "admin_1"))
        .unique();
      return user!._id;
    });

    await admin.mutation(api.projectEquipment.setStartup, {
      itemId,
      serialNumber: " 512KCZT0A123 ",
      startupDate: T0,
      startupTicketNumber: "CH-88231",
      responsibleId,
    });
    const [item] = await admin.query(api.projectEquipment.listUnassigned, { projectId });
    expect(item).toMatchObject({
      serialNumber: "512KCZT0A123",
      startupDate: T0,
      startupTicketNumber: "CH-88231",
      responsibleId,
      status: "installing",
    });

    await admin.mutation(api.projectEquipment.setStartup, { itemId, startupDate: null });
    const [cleared] = await admin.query(api.projectEquipment.listUnassigned, { projectId });
    expect(cleared).toMatchObject({ startupDate: null, startupTicketNumber: "CH-88231" });

    const history = await t.run(
      async (ctx) =>
        await ctx.db
          .query("equipmentHistory")
          .withIndex("by_equipment", (q) => q.eq("equipmentId", itemId))
          .collect()
    );
    expect(history.filter((h) => h.action === "startup")).toHaveLength(2);
  });
});

describe("auditoria: quem lançou", () => {
  test("a escrita por token de agente fica marcada; a do app, não", async () => {
    const seeded = await seed();
    const { t, admin } = seeded;
    const tokenId = await t.run(async (ctx) => {
      const user = await ctx.db
        .query("users")
        .withIndex("by_clerkId", (q) => q.eq("clerkId", "admin_1"))
        .unique();
      return await ctx.db.insert("agentTokens", {
        userId: user!._id,
        name: "RLP Bot",
        tokenHash: "hash",
        tokenPrefix: "rlp_12345678",
        permission: "full_access",
        createdAt: T0,
      });
    });
    const asAgent = t.withIdentity({
      subject: "admin_1",
      "agent_token.id": tokenId,
      "agent_token.permission": "full_access",
    });

    const { contractId } = await asAgent.mutation(
      api.contracts.upsert,
      contractArgs(seeded)
    );
    await admin.mutation(api.contracts.update, { contractId, notes: "Conferido" });

    const logs = await admin.query(api.auditLogs.listByRecord, {
      tableName: "contracts",
      recordId: contractId,
      paginationOpts: { numItems: 10, cursor: null },
    });
    const byAction = Object.fromEntries(logs.page.map((log) => [log.action, log]));
    expect(byAction.create).toMatchObject({
      agentTokenName: "RLP Bot",
      source: "PRC:26.37475APRC",
    });
    expect(byAction.update).toMatchObject({ agentTokenName: null });
  });

  test("a atualização por referência externa também registra a origem", async () => {
    const seeded = await seed();
    const { admin } = seeded;
    const sourcesOf = async (tableName: string, recordId: string) => {
      const logs = await admin.query(api.auditLogs.listByRecord, {
        tableName,
        recordId,
        paginationOpts: { numItems: 10, cursor: null },
      });
      return Object.fromEntries(logs.page.map((log) => [log.action, log.source]));
    };

    const { contractId } = await admin.mutation(api.contracts.upsert, contractArgs(seeded));
    await admin.mutation(api.contracts.upsert, {
      ...contractArgs(seeded),
      title: "Contrato climatização (rev. 1)",
    });
    expect(await sourcesOf("contracts", contractId)).toEqual({
      create: "PRC:26.37475APRC",
      update: "PRC:26.37475APRC",
    });

    const supplier = { name: "Dufrio", externalSource: "OMIE", externalId: "77" };
    const { supplierId } = await admin.mutation(api.suppliers.upsert, supplier);
    await admin.mutation(api.suppliers.upsert, { ...supplier, phone: "11 4000-1000" });
    expect(await sourcesOf("suppliers", supplierId)).toEqual({
      create: "OMIE:77",
      update: "OMIE:77",
    });

    const proposal = {
      supplierId,
      receivedAt: T0,
      lines: [{ rawDescription: "Isolamento 3/8", unitPriceCents: 900 }],
      externalSource: "CO",
      externalId: "26.37787",
    };
    const { proposalId } = await admin.mutation(api.quoteProposals.upsert, proposal);
    await admin.mutation(api.quoteProposals.upsert, { ...proposal, paymentTerms: "28 DDL" });
    expect(await sourcesOf("quoteProposals", proposalId)).toEqual({
      create: "CO:26.37787",
      update: "CO:26.37787",
    });

    const medicao = {
      contractId,
      basis: "valor_fixo" as const,
      amountCents: 40_000,
      referenceDate: T0,
      externalSource: "NF",
      externalId: "1001",
    };
    const { medicaoId } = await admin.mutation(api.medicoes.upsertMedicao, medicao);
    await admin.mutation(api.medicoes.upsertMedicao, { ...medicao, invoiceNumber: "1001" });
    expect(await sourcesOf("medicoes", medicaoId)).toEqual({
      create: "NF:1001",
      update: "NF:1001",
    });

    // Um contrato lançado à mão que ganha a referência: o vínculo tem origem.
    const manualId = await admin.mutation(api.contracts.create, {
      ...contractArgs(seeded),
      externalSource: undefined,
      externalId: undefined,
    });
    await admin.mutation(api.contracts.update, {
      contractId: manualId,
      externalSource: "PRC",
      externalId: "26.99999",
    });
    expect((await sourcesOf("contracts", manualId)).update).toBe("PRC:26.99999");
  });
});
