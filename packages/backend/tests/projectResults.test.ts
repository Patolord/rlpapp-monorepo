import { describe, expect, test } from "vitest";
import { api } from "../convex/_generated/api";
import type { Doc, Id } from "../convex/_generated/dataModel";
import { calculateProjectResult, type ProjectResultInput } from "../convex/model/results/calc";
import { setup, withUser } from "./helpers";

type Tester = ReturnType<typeof setup>;

/** Contrato de R$ 100 mil, orçado em 60 mil (40 material + 20 mão de obra), imposto de 10%. */
const BASE: ProjectResultInput = {
  contractCents: 10_000_000,
  directBilledCents: 0,
  taxPercent: 10,
  lines: {
    material: { budgetCents: 4_000_000, committedCents: 0 },
    labor: { budgetCents: 2_000_000, committedCents: 0 },
    other: { committedCents: 0 },
  },
  hasStockTransfers: false,
  truncated: false,
};

describe("cálculo do resultado", () => {
  test("sem nada comprometido, o previsto é o orçado", () => {
    expect(calculateProjectResult(BASE)).toMatchObject({
      taxCents: 1_000_000,
      expectedCents: 6_000_000,
      budgetedProfitCents: 3_000_000,
      expectedProfitCents: 3_000_000,
      expectedMarginPercent: 30,
      varianceCents: 0,
      gaps: [],
    });
  });

  test("comprometer mais que o orçado tira do lucro na hora", () => {
    const result = calculateProjectResult({
      ...BASE,
      lines: { ...BASE.lines, material: { budgetCents: 4_000_000, committedCents: 4_500_000 } },
    });
    expect(result).toMatchObject({ expectedProfitCents: 2_500_000, varianceCents: -500_000 });
  });

  test("o previsto informado vale no lugar do orçado, mas nunca abaixo do comprometido", () => {
    const material = (expectedOverrideCents: number) =>
      calculateProjectResult({
        ...BASE,
        lines: {
          ...BASE.lines,
          material: { budgetCents: 4_000_000, committedCents: 3_000_000, expectedOverrideCents },
        },
      }).lines[0]!.expectedCents;
    expect(material(3_500_000)).toBe(3_500_000);
    expect(material(1_000_000)).toBe(3_000_000);
  });

  test("o imposto não incide sobre o material faturado direto ao cliente", () => {
    expect(calculateProjectResult({ ...BASE, directBilledCents: 4_000_000 }).taxCents).toBe(600_000);
  });

  test("faltando orçado ou imposto, não inventa lucro e diz o que falta", () => {
    const { taxPercent: _tax, ...withoutTax } = BASE;
    const result = calculateProjectResult({
      ...withoutTax,
      lines: { ...BASE.lines, labor: { committedCents: 500_000 } },
    });
    expect(result).toMatchObject({
      expectedProfitCents: null,
      varianceCents: null,
      uncommittedCents: 9_500_000,
      gaps: ["budget", "tax"],
    });
  });

  test("imposto zero é informado; material do estoque só avisa", () => {
    const result = calculateProjectResult({ ...BASE, taxPercent: 0, hasStockTransfers: true });
    expect(result).toMatchObject({ expectedProfitCents: 4_000_000, gaps: ["stock"] });
  });
});

async function seedProject(t: Tester, name: string) {
  return await t.run(async (ctx) => {
    const projectId = await ctx.db.insert("projects", { name, floors: [], createdAt: 1 });
    await ctx.db.insert("contracts", {
      projectId,
      direction: "client_sale",
      title: "Contrato",
      valueCents: 10_000_000,
      createdAt: 1,
    });
    return projectId;
  });
}

async function seedOrder(
  t: Tester,
  projectId: Id<"projects">,
  fields: Partial<Doc<"purchaseOrders">> & { number: string; amountCents: number }
) {
  return await t.run((ctx) =>
    ctx.db.insert("purchaseOrders", {
      projectId,
      status: "authorized",
      issuedAt: 1,
      createdAt: 1,
      ...fields,
    })
  );
}

const NO_BUDGET = {
  materialCents: null,
  laborCents: null,
  otherCents: null,
  taxPercent: null,
  expectedMaterialCents: null,
  expectedLaborCents: null,
  expectedOtherCents: null,
  takeoffId: null,
};

describe("resultado da obra", () => {
  test("só a diretoria vê e edita", async () => {
    const t = setup();
    const projectId = await seedProject(t, "Obra");
    for (const role of ["admin", "engenheiro", "compras"] as const) {
      const user = await withUser(t, { clerkId: role, roles: [role] });
      await expect(user.query(api.projectResults.getProject, { projectId })).rejects.toThrow();
      await expect(user.query(api.projectResults.ranking, {})).rejects.toThrow();
      await expect(
        user.mutation(api.projectResults.saveBudget, { projectId, ...NO_BUDGET })
      ).rejects.toThrow();
    }
  });

  test("soma OCs que contam, empreiteiros e despesas", async () => {
    const t = setup();
    const director = await withUser(t, { clerkId: "d", roles: ["director"] });
    const projectId = await seedProject(t, "Obra");
    const replaced = await seedOrder(t, projectId, { number: "1", amountCents: 900_000 });
    await seedOrder(t, projectId, {
      number: "2",
      amountCents: 1_000_000,
      billing: "direct",
      supersedesId: replaced,
    });
    await seedOrder(t, projectId, { number: "3", amountCents: 500_000 });
    await seedOrder(t, projectId, { number: "4", amountCents: 7_000_000, status: "draft" });
    await seedOrder(t, projectId, { number: "5", amountCents: 7_000_000, status: "cancelled" });
    await t.run((ctx) =>
      ctx.db.insert("contracts", {
        projectId,
        direction: "contractor_hire",
        title: "Empreiteiro",
        valueCents: 1_200_000,
        createdAt: 1,
      })
    );
    await director.mutation(api.projectResults.addExpense, {
      projectId,
      category: "labor",
      description: "Equipe própria",
      amountCents: 300_000,
      incurredAt: 1,
    });
    await director.mutation(api.projectResults.addExpense, {
      projectId,
      category: "freight",
      description: "Frete",
      amountCents: 50_000,
      incurredAt: 2,
    });
    await director.mutation(api.projectResults.saveBudget, {
      projectId,
      ...NO_BUDGET,
      materialCents: 4_000_000,
      laborCents: 2_000_000,
      taxPercent: 10,
    });

    expect(await director.query(api.projectResults.getProject, { projectId })).toMatchObject({
      purchaseOrderCount: 2,
      contractorCents: 1_200_000,
      ownLaborCents: 300_000,
      directBilledCents: 1_000_000,
      committedCents: 3_050_000,
      uncommittedCents: 6_950_000,
      taxCents: 900_000,
      expectedCents: 6_050_000,
      expectedProfitCents: 3_050_000,
      varianceCents: -50_000,
      gaps: [],
    });
  });

  test("despesa: valida, corrige e remove", async () => {
    const t = setup();
    const director = await withUser(t, { clerkId: "d", roles: ["director"] });
    const projectId = await seedProject(t, "Obra");
    const expense = { category: "meals" as const, description: "Almoço", amountCents: 100, incurredAt: 1 };
    await expect(
      director.mutation(api.projectResults.addExpense, { projectId, ...expense, amountCents: 0 })
    ).rejects.toThrow("maior que zero");
    const expenseId = await director.mutation(api.projectResults.addExpense, { projectId, ...expense });
    await director.mutation(api.projectResults.updateExpense, { expenseId, ...expense, amountCents: 250 });
    expect(await director.query(api.projectResults.listExpenses, { projectId })).toMatchObject([
      { description: "Almoço", amountCents: 250 },
    ]);
    await director.mutation(api.projectResults.removeExpense, { expenseId });
    expect(await director.query(api.projectResults.listExpenses, { projectId })).toEqual([]);
  });

  test("custo orçado vem do orçamento publicado da própria obra", async () => {
    const t = setup();
    const director = await withUser(t, { clerkId: "d", roles: ["director"] });
    const projectId = await seedProject(t, "Obra");
    const other = await seedProject(t, "Outra");
    const sheet = {
      name: "AC",
      bdi: 1.4,
      extrasPct: 5,
      materialCents: 1000,
      laborCents: 400,
      extrasEachCents: 70,
      totalCents: 1610,
      proposalCents: 2254,
    };
    const takeoffId = await t.run((ctx) =>
      ctx.db.insert("takeoffs", {
        projectId,
        name: "Orçamento",
        createdAt: 1,
        budget: { sheets: [sheet, { ...sheet, name: "Exaustão" }] },
      })
    );
    expect(await director.query(api.projectResults.publishedBudgets, { projectId })).toEqual([
      {
        takeoffId,
        name: "Orçamento",
        publishedAt: null,
        materialCents: 2000,
        laborCents: 800,
        otherCents: 420,
        proposalCents: 4508,
      },
    ]);
    await expect(
      director.mutation(api.projectResults.saveBudget, { projectId: other, ...NO_BUDGET, takeoffId })
    ).rejects.toThrow("não é desta obra");
  });

  test("o ranking começa por quem mais perdeu lucro e deixa as incompletas no fim", async () => {
    const t = setup();
    const director = await withUser(t, { clerkId: "d", roles: ["director"] });
    const complete = { ...NO_BUDGET, materialCents: 4_000_000, laborCents: 2_000_000, taxPercent: 10 };
    await seedProject(t, "A incompleta");
    const fine = await seedProject(t, "B no orçado");
    const over = await seedProject(t, "C estourada");
    await director.mutation(api.projectResults.saveBudget, { projectId: fine, ...complete });
    await director.mutation(api.projectResults.saveBudget, { projectId: over, ...complete });
    await seedOrder(t, over, { number: "1", amountCents: 4_600_000 });
    await t.run((ctx) => ctx.db.insert("projects", { name: "Arquivada", floors: [], status: "archived", createdAt: 1 }));

    const rows = await director.query(api.projectResults.ranking, {});
    expect(rows.map((row) => [row.projectName, row.varianceCents])).toEqual([
      ["C estourada", -600_000],
      ["B no orçado", 0],
      ["A incompleta", null],
    ]);
  });
});

describe("medições com faturamento direto", () => {
  test("o material faturado direto sai do saldo uma vez só", async () => {
    const t = setup();
    const director = await withUser(t, { clerkId: "d", roles: ["director"] });
    const projectId = await seedProject(t, "Obra");
    await seedOrder(t, projectId, { number: "1", amountCents: 4_000_000, billing: "direct" });
    await seedOrder(t, projectId, { number: "2", amountCents: 1_000_000 });
    const [contract] = await director.query(api.medicoes.listContracts, { projectId });
    const medicaoId = await director.mutation(api.medicoes.createMedicao, {
      contractId: contract!._id,
      basis: "valor_fixo",
      amountCents: 5_000_000,
      referenceDate: 1,
    });
    const balance = async () => {
      const [row] = (await director.query(api.medicoes.getOverview, {})) as {
        directBilledCents: number;
        saldoCents: number;
      }[];
      return [row!.directBilledCents, row!.saldoCents];
    };
    expect(await balance()).toEqual([4_000_000, 1_000_000]);
    expect(await director.query(api.medicoes.getDirectBilling, { projectId })).toBe(4_000_000);

    // A medição que já inclui parte do faturamento direto não o desconta de novo.
    await director.mutation(api.medicoes.setBilling, { medicaoId, directBillingCents: 1_000_000 });
    expect(await balance()).toEqual([3_000_000, 2_000_000]);
  });
});
