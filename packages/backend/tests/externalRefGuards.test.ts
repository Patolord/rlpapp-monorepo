import { describe, expect, test } from "vitest";
import { api } from "../convex/_generated/api";
import { setup, withUser } from "./helpers";

// Guardas das cargas por referência externa (ver externalRef.test.ts): o que
// uma automação não pode conseguir mesmo repetindo ou corrigindo um
// lançamento.

const T0 = Date.UTC(2026, 10, 2, 15);
/** Um milissegundo além do que `Date` representa. */
const BEYOND_DATE_RANGE = 8.64e15 + 1;

async function seed() {
  const t = setup();
  const ids = await t.run(async (ctx) => {
    const customerId = await ctx.db.insert("customers", {
      name: "Construtora Alfa",
      nameNormalized: "construtora alfa",
      active: true,
      createdAt: T0,
    });
    const project = (legacyNumber: number) =>
      ctx.db.insert("projects", {
        name: `Obra ${legacyNumber}`,
        slug: `obra-${legacyNumber}`,
        customerId,
        legacyNumber,
        floors: [],
        createdAt: T0,
      });
    return {
      customerId,
      projectId: await project(1823),
      otherProjectId: await project(1796),
    };
  });
  const admin = await withUser(t, { clerkId: "admin_1", roles: ["admin"] });
  return { t, admin, ...ids };
}

type Seeded = Awaited<ReturnType<typeof seed>>;

function contractArgs({ customerId, projectId }: Seeded, externalId = "26.37475APRC") {
  return {
    title: "Contrato climatização",
    direction: "client_sale" as const,
    kind: "base" as const,
    projectId,
    customerId,
    serviceItems: [{ description: "Instalação VRF", valueCents: 100_000 }],
    externalSource: "PRC",
    externalId,
  };
}

describe("contratos", () => {
  test("espaços dentro do externalId fazem parte dele: são dois contratos", async () => {
    const seeded = await seed();
    const { admin, projectId } = seeded;

    const spaced = await admin.mutation(api.contracts.upsert, contractArgs(seeded, "A  B"));
    const single = await admin.mutation(api.contracts.upsert, contractArgs(seeded, " A B "));
    expect(single.created).toBe(true);
    expect(single.contractId).not.toBe(spaced.contractId);

    const listed = await admin.query(api.contracts.list, { projectId });
    expect(listed.map((c) => c.externalId).sort()).toEqual(["A  B", "A B"]);
  });

  test("contrato com medições não muda de obra; repetir na mesma obra continua valendo", async () => {
    const seeded = await seed();
    const { admin, projectId, otherProjectId } = seeded;
    const { contractId } = await admin.mutation(api.contracts.upsert, contractArgs(seeded));
    await admin.mutation(api.medicoes.createMedicao, {
      contractId,
      basis: "percentual",
      percent: 10,
      referenceDate: T0,
    });

    const refusal = {
      data: { code: "RULE_VIOLATION", message: expect.stringContaining("outra obra") },
    };
    await expect(
      admin.mutation(api.contracts.upsert, {
        ...contractArgs(seeded),
        projectId: otherProjectId,
      })
    ).rejects.toMatchObject(refusal);
    await expect(
      admin.mutation(api.contracts.update, { contractId, projectId: otherProjectId })
    ).rejects.toMatchObject(refusal);

    const replay = await admin.mutation(api.contracts.upsert, {
      ...contractArgs(seeded),
      title: "Contrato climatização (revisado)",
    });
    expect(replay).toEqual({ contractId, created: false });
    const medicoes = await admin.query(api.medicoes.listMedicoes, { projectId });
    expect(medicoes).toHaveLength(1);
    const contracts = await admin.query(api.medicoes.listContracts, { projectId });
    expect(contracts.map((c) => c._id)).toEqual([contractId]);
  });

  test("sem medições, o contrato pode mudar de obra", async () => {
    const seeded = await seed();
    const { admin, otherProjectId } = seeded;
    const { contractId } = await admin.mutation(api.contracts.upsert, contractArgs(seeded));

    await admin.mutation(api.contracts.upsert, {
      ...contractArgs(seeded),
      projectId: otherProjectId,
    });
    const moved = await admin.query(api.contracts.list, { projectId: otherProjectId });
    expect(moved.map((c) => c._id)).toEqual([contractId]);
  });
});

describe("datas fora do que Date representa", () => {
  test("setBilling recusa nos três campos de data, e null continua limpando", async () => {
    const seeded = await seed();
    const { admin, projectId } = seeded;
    const { contractId } = await admin.mutation(api.contracts.upsert, contractArgs(seeded));
    const medicaoId = await admin.mutation(api.medicoes.createMedicao, {
      contractId,
      basis: "percentual",
      percent: 10,
      referenceDate: T0,
    });

    for (const field of ["invoiceIssuedAt", "dueDate", "receivedAt"] as const) {
      await expect(
        admin.mutation(api.medicoes.setBilling, { medicaoId, [field]: BEYOND_DATE_RANGE })
      ).rejects.toThrow("não é uma data válida");
    }
    await admin.mutation(api.medicoes.setBilling, { medicaoId, dueDate: 8.64e15 });
    await admin.mutation(api.medicoes.setBilling, { medicaoId, dueDate: null });
    const [medicao] = await admin.query(api.medicoes.listMedicoes, { projectId });
    expect(medicao).toMatchObject({ invoiceIssuedAt: null, dueDate: null, receivedAt: null });
  });

  test("setStartup recusa a data do startup, e null continua limpando", async () => {
    const { admin, projectId } = await seed();
    const itemId = await admin.mutation(api.projectEquipment.createUnassigned, {
      projectId,
      kind: "condensadora",
      modelo: "ARUN160",
    });
    await admin.mutation(api.projectEquipment.setStartup, { itemId, startupDate: T0 });

    await expect(
      admin.mutation(api.projectEquipment.setStartup, {
        itemId,
        startupDate: BEYOND_DATE_RANGE,
      })
    ).rejects.toThrow("A data do startup não é uma data válida");
    const [kept] = await admin.query(api.projectEquipment.listUnassigned, { projectId });
    expect(kept.startupDate).toBe(T0);

    await admin.mutation(api.projectEquipment.setStartup, { itemId, startupDate: null });
    const [cleared] = await admin.query(api.projectEquipment.listUnassigned, { projectId });
    expect(cleared.startupDate).toBeNull();
  });
});

describe("propostas", () => {
  async function seedSuppliers() {
    const seeded = await seed();
    const supplierId = await seeded.admin.mutation(api.suppliers.create, { name: "Dufrio" });
    const otherSupplierId = await seeded.admin.mutation(api.suppliers.create, {
      name: "Frigelar",
    });
    return { ...seeded, supplierId, otherSupplierId };
  }

  const proposalArgs = (
    supplierId: Awaited<ReturnType<typeof seedSuppliers>>["supplierId"],
    reference: string,
    externalId: string
  ) => ({
    supplierId,
    receivedAt: T0,
    reference,
    lines: [{ rawDescription: "Tubo de cobre 3/8", unitPriceCents: 4_500 }],
    externalSource: "CO",
    externalId,
  });

  test("create repetido responde ALREADY_EXISTS pela referência externa, não pelo número", async () => {
    const { admin, supplierId } = await seedSuppliers();
    const args = proposalArgs(supplierId, "26.37787CO", "26.37787");
    const { proposalId } = await admin.mutation(api.quoteProposals.create, args);

    await expect(admin.mutation(api.quoteProposals.create, args)).rejects.toMatchObject({
      data: {
        code: "ALREADY_EXISTS",
        message: `Já existe uma proposta com a origem CO:26.37787 (${proposalId})`,
      },
    });
    // Sem a mesma referência externa, vale a regra do número por fornecedor.
    await expect(
      admin.mutation(api.quoteProposals.create, { ...args, externalId: "outra" })
    ).rejects.toMatchObject({ data: { code: "RULE_VIOLATION" } });
  });

  test("upsert e update não deixam duas propostas do fornecedor com o mesmo número", async () => {
    const { admin, supplierId, otherSupplierId } = await seedSuppliers();
    const a = proposalArgs(supplierId, "PED-1", "1");
    const b = proposalArgs(supplierId, "PED-2", "2");
    const first = await admin.mutation(api.quoteProposals.upsert, a);
    const second = await admin.mutation(api.quoteProposals.upsert, b);

    const duplicate = `Proposta ped 2 deste fornecedor já registrada (${second.proposalId})`;
    await expect(
      admin.mutation(api.quoteProposals.upsert, { ...a, reference: "ped 2" })
    ).rejects.toThrow(duplicate);
    await expect(
      admin.mutation(api.quoteProposals.update, {
        proposalId: first.proposalId,
        reference: "ped 2",
      })
    ).rejects.toThrow(duplicate);

    // De outro fornecedor com o mesmo número: trazê-la para este esbarra na regra.
    const third = await admin.mutation(
      api.quoteProposals.upsert,
      proposalArgs(otherSupplierId, "PED-2", "3")
    );
    await expect(
      admin.mutation(api.quoteProposals.update, { proposalId: third.proposalId, supplierId })
    ).rejects.toThrow("já registrada");

    // Repetir os mesmos dados, ou corrigir outro campo, continua passando.
    const replay = await admin.mutation(api.quoteProposals.upsert, {
      ...a,
      paymentTerms: "28 DDL",
    });
    expect(replay).toMatchObject({ proposalId: first.proposalId, created: false });
    const stored = await admin.query(api.quoteProposals.get, { proposalId: first.proposalId });
    expect(stored).toMatchObject({ reference: "PED-1", paymentTerms: "28 DDL" });
  });

  test("list por obra e fornecedor acha a proposta antiga atrás de mais de mil de outro fornecedor", async () => {
    const { t, admin, projectId, supplierId, otherSupplierId } = await seedSuppliers();
    await t.run(async (ctx) => {
      const insert = (supplier: typeof supplierId, receivedAt: number) =>
        ctx.db.insert("quoteProposals", {
          supplierId: supplier,
          projectId,
          receivedAt,
          weekStart: receivedAt,
          createdAt: receivedAt,
        });
      await insert(supplierId, T0);
      for (let i = 1; i <= 1001; i++) await insert(otherSupplierId, T0 + i);
    });

    const found = await admin.query(api.quoteProposals.list, { projectId, supplierId });
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ supplierId, receivedAt: T0 });

    const ofOther = await admin.query(api.quoteProposals.list, {
      projectId,
      supplierId: otherSupplierId,
      limit: 3,
    });
    expect(ofOther.map((p) => p.receivedAt)).toEqual([T0 + 1001, T0 + 1000, T0 + 999]);
  });
});
