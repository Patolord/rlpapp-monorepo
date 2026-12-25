import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../convex/_generated/api";
import type { Doc, Id } from "../convex/_generated/dataModel";
import { setup, withUser } from "./helpers";

// Uma quarta-feira, ao meio-dia em Brasília.
const TODAY = "2027-01-06";
const at = (day: string) => Date.parse(`${day}T12:00:00Z`);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(Date.parse(`${TODAY}T15:00:00Z`));
});
afterEach(() => {
  vi.useRealTimers();
});

type T = ReturnType<typeof setup>;

async function seed() {
  const t = setup();
  const director = await withUser(t, { clerkId: "cash_director", roles: ["director"] });
  const ids = await t.run(async (ctx) => {
    const userId = (await ctx.db.query("users").first())!._id;
    const customerId = await ctx.db.insert("customers", {
      name: "Construtora Alfa",
      nameNormalized: "construtora alfa",
      active: true,
      createdAt: 0,
    });
    const projectId = await ctx.db.insert("projects", {
      name: "Edifício Aurora",
      slug: "edificio-aurora",
      floors: [],
      status: "in_progress",
      createdAt: 0,
    });
    const contractId = await ctx.db.insert("contracts", {
      projectId,
      customerId,
      direction: "client_sale",
      title: "Climatização",
      valueCents: 1_000_000_00,
      retentionPercent: 5,
      createdAt: 0,
    });
    const supplierId = await ctx.db.insert("suppliers", {
      name: "Frio Peças",
      active: true,
      createdAt: 0,
    });
    const contractorId = await ctx.db.insert("contractors", {
      name: "Montagens Beta",
      nameNormalized: "montagens beta",
      active: true,
      createdAt: 0,
    });
    return { userId, projectId, contractId, supplierId, contractorId };
  });

  const medicao = (fields: Partial<Doc<"medicoes">> & Pick<Doc<"medicoes">, "status">) =>
    t.run((ctx) =>
      ctx.db.insert("medicoes", {
        projectId: ids.projectId,
        contractId: ids.contractId,
        sequence: 1,
        basis: "valor_fixo",
        amountCents: 100_000_00,
        referenceDate: at("2026-06-30"),
        createdBy: ids.userId,
        createdAt: 0,
        ...fields,
      })
    );
  const order = (fields: Partial<Doc<"purchaseOrders">> = {}) =>
    t.run((ctx) =>
      ctx.db.insert("purchaseOrders", {
        number: "26.00001CO",
        projectId: ids.projectId,
        supplierId: ids.supplierId,
        amountCents: 30_000_00,
        billing: "rlp",
        issuedAt: at("2027-01-04"),
        status: "authorized",
        createdAt: 0,
        ...fields,
      })
    );
  const forecast = () => director.query(api.cashflow.forecast, { today: TODAY });
  const balance = (balanceCents = 50_000_00, day = TODAY) =>
    director.mutation(api.cashflow.saveBalance, { day, balanceCents });
  return { t, director, medicao, order, forecast, balance, ...ids };
}

async function payrollRun(t: T, year: number, month: number, line: Partial<Doc<"payrollLines">> = {}) {
  await t.run(async (ctx) => {
    const employeeId = await ctx.db.insert("employees", {
      name: "Pessoa Sigilosa",
      nameNormalized: "pessoa sigilosa",
      status: "active",
      paymentMethod: "pix",
      baseSalaryCents: 10_000_00,
      receivesFoodBasket: false,
      dailyTransitCents: 0,
      defaultTransportFoodDays: 0,
      createdAt: 0,
    });
    const runId = await ctx.db.insert("payrollRuns", {
      year,
      paymentMonth: month,
      referenceYear: month === 1 ? year - 1 : year,
      referenceMonth: month === 1 ? 12 : month - 1,
      paymentDay: 5,
      status: "draft",
      mealVoucherPerDayCents: 0,
      foodBasketCents: 0,
      defaultDailyTransitCents: 0,
      defaultTransportFoodDays: 0,
      createdAt: 0,
    });
    await ctx.db.insert("payrollLines", {
      runId,
      employeeId,
      name: "Pessoa Sigilosa",
      baseSalaryCents: 10_000_00,
      paymentMethod: "pix",
      earningsCents: 10_000_00,
      deductionsCents: 0,
      foodBasketEnabled: false,
      transportFoodDays: 0,
      dailyTransitCents: 0,
      supplementCents: 0,
      thirteenthFirstCents: 0,
      thirteenthSecondCents: 0,
      manualLoanDeductionCents: 0,
      paid: false,
      mealVoucherCents: 0,
      transitVoucherCents: 0,
      foodBasketCents: 0,
      scheduledLoanDeductionCents: 0,
      totalLoanDeductionCents: 0,
      totalPaymentCents: 12_000_00,
      createdAt: 0,
      ...line,
    });
  });
}

const settings = {
  minimumCents: null,
  payrollChargesPercent: null,
  revenueTaxPercent: null,
  receivableDays: 30,
  payableDays: 30,
};

describe("quem vê o caixa", () => {
  test("só a diretoria, ou quem recebeu a permissão", async () => {
    const { t } = await seed();
    for (const role of ["admin", "engenharia", "compras", "rh"] as const) {
      const user = await withUser(t, { clerkId: `cash_${role}`, roles: [role] });
      await expect(user.query(api.cashflow.forecast, { today: TODAY })).rejects.toThrow(
        "Seu usuário não tem acesso ao caixa"
      );
      await expect(
        user.mutation(api.cashflow.saveBalance, { day: TODAY, balanceCents: 1 })
      ).rejects.toThrow("Seu usuário não pode editar o caixa");
    }
    const reader = await withUser(t, {
      clerkId: "cash_reader",
      roles: ["compras"],
      permissionGrants: ["caixa.read"],
    });
    expect((await reader.query(api.cashflow.forecast, { today: TODAY })).balance).toBeNull();
    await expect(
      reader.mutation(api.cashflow.saveBalance, { day: TODAY, balanceCents: 1 })
    ).rejects.toThrow("Seu usuário não pode editar o caixa");
  });

  test("a auditoria do caixa e do resultado pede a mesma permissão da tela", async () => {
    const s = await seed();
    await s.balance(50_000_00);
    const admin = await withUser(s.t, { clerkId: "cash_admin", roles: ["admin"] });
    const paginationOpts = { numItems: 10, cursor: null };
    const byTable = (user: typeof admin, tableName: string) =>
      user.query(api.auditLogs.listByTable, { tableName, paginationOpts });
    for (const tableName of ["cashSettings", "cashBalances", "cashEntries", "cashPaymentPlans"]) {
      await expect(byTable(admin, tableName)).rejects.toThrow("não tem acesso ao caixa");
      await expect(
        admin.query(api.auditLogs.listByRecord, { tableName, recordId: "x", paginationOpts })
      ).rejects.toThrow("não tem acesso ao caixa");
    }
    for (const tableName of ["projectBudgets", "projectExpenses"]) {
      await expect(byTable(admin, tableName)).rejects.toThrow("Seu usuário não");
    }
    expect((await byTable(admin, "users")).page).toEqual([]);
    expect((await byTable(s.director, "cashBalances")).page).toHaveLength(1);
  });

  test("a folha aparece só como total, sem nome", async () => {
    const s = await seed();
    await payrollRun(s.t, 2027, 2);
    const result = await s.forecast();
    expect(result.movements.map((m) => m.label)).toContain("Folha de fev/2027");
    expect(JSON.stringify(result)).not.toContain("Sigilosa");
  });
});

describe("recebimentos", () => {
  test("a medição aprovada entra líquida, no vencimento", async () => {
    const s = await seed();
    await s.medicao({
      status: "aprovada",
      approvedAt: at("2026-12-20"),
      dueDate: at("2027-01-20"),
      directBillingCents: 20_000_00,
    });
    const { movements } = await s.forecast();
    // 100 mil, menos 5% de retenção do contrato e 20 mil faturados direto.
    expect(movements).toEqual([
      expect.objectContaining({
        kind: "medicao",
        day: "2027-01-20",
        amountCents: 75_000_00,
        certainty: "dated",
        projectSlug: "edificio-aurora",
      }),
    ]);
  });

  test("atrasada sai da conta e vai para a conferência; recebida depois do saldo entra", async () => {
    const s = await seed();
    await s.balance(1_000_00, "2027-01-04");
    await s.medicao({ status: "aprovada", approvedAt: 1, dueDate: at("2026-12-20") });
    await s.medicao({
      status: "paga",
      approvedAt: 1,
      sequence: 2,
      paidAt: at("2027-01-05"),
      receivedAt: at("2027-01-05"),
      receivedCents: 500_00,
    });
    const result = await s.forecast();
    expect(result.review).toEqual([expect.objectContaining({ kind: "medicao", dueOn: "2026-12-20" })]);
    expect(result.lateReceivablesCents).toBe(result.review[0]!.amountCents);
    expect(result.openingCents).toBe(1_500_00);
  });

  test("prevê as próximas medições pelo ritmo, até acabar o contrato", async () => {
    const s = await seed();
    await s.t.run((ctx) => ctx.db.patch("contracts", s.contractId, { valueCents: 400_000_00 }));
    // 300 mil em 90 dias: 100 mil por mês, e só restam 100 mil a medir.
    await s.medicao({
      status: "paga",
      amountCents: 300_000_00,
      retentionCents: 0,
      referenceDate: at("2026-12-31"),
      paidAt: at("2027-01-02"),
      receivedAt: at("2027-01-02"),
    });
    const { movements } = await s.forecast();
    expect(movements).toEqual([
      expect.objectContaining({
        kind: "medicao_expected",
        label: "Medição prevista de jan/2027",
        day: "2027-03-02",
        amountCents: 100_000_00,
        certainty: "expected",
      }),
    ]);
  });

  test("medição com data futura é prevista, mas não vira ritmo", async () => {
    const s = await seed();
    await s.medicao({ status: "rascunho", referenceDate: at("2027-02-10") });
    const { movements } = await s.forecast();
    expect(movements.map((m) => m.label)).toEqual(["Medição 1, em rascunho"]);
  });

  test("o faturamento direto antigo também sai do que falta medir", async () => {
    const s = await seed();
    await s.t.run((ctx) => ctx.db.patch("contracts", s.contractId, { valueCents: 400_000_00 }));
    await s.order({ billing: "direct", amountCents: 60_000_00, issuedAt: at("2025-06-01") });
    await s.medicao({
      status: "paga",
      amountCents: 300_000_00,
      retentionCents: 0,
      referenceDate: at("2026-12-31"),
      receivedAt: at("2027-01-02"),
    });
    const { movements } = await s.forecast();
    expect(movements.map((m) => m.amountCents)).toEqual([40_000_00]);
  });

  test("obra pausada não ganha medição prevista", async () => {
    const s = await seed();
    await s.t.run((ctx) => ctx.db.patch("projects", s.projectId, { status: "paused" }));
    await s.medicao({ status: "paga", referenceDate: at("2026-12-31"), receivedAt: at("2027-01-02") });
    expect((await s.forecast()).movements).toEqual([]);
  });

  test("o imposto do que foi faturado vence no dia 20 do mês seguinte", async () => {
    const s = await seed();
    await s.director.mutation(api.cashflow.saveSettings, { ...settings, revenueTaxPercent: 10 });
    await s.medicao({
      status: "aprovada",
      approvedAt: at("2026-12-20"),
      dueDate: at("2027-01-25"),
      directBillingCents: 20_000_00,
    });
    const tax = (await s.forecast()).movements.filter((m) => m.kind === "revenue_tax");
    expect(tax).toEqual([
      expect.objectContaining({
        label: "Imposto sobre o faturamento de dez/2026",
        day: "2027-01-20",
        amountCents: 8_000_00,
      }),
    ]);
  });
});

describe("pagamentos", () => {
  test("a OC sem data sai no prazo padrão depois da entrega; a de faturamento direto, não", async () => {
    const s = await seed();
    await s.order({ expectedDeliveryAt: at("2027-01-10") });
    await s.order({ number: "26.00002CO", billing: "direct" });
    await s.order({ number: "26.00003CO", status: "draft" });
    await s.order({ number: "26.00004CO", status: "cancelled" });
    const { movements } = await s.forecast();
    expect(movements).toEqual([
      expect.objectContaining({
        label: "OC 26.00001CO · Frio Peças",
        day: "2027-02-09",
        certainty: "estimated",
      }),
    ]);
  });

  test("a OC substituída sai quando a nova é emitida", async () => {
    const s = await seed();
    const old = await s.order();
    await s.order({ number: "26.00002CO", supersedesId: old, amountCents: 1_00 });
    expect((await s.forecast()).movements.map((m) => m.amountCents)).toEqual([1_00]);
  });

  test("OC antiga sem confirmação espera conferência, e marcar como paga não mexe no saldo", async () => {
    const s = await seed();
    const id = await s.order({ issuedAt: at("2026-08-01"), status: "invoiced" });
    expect((await s.forecast()).review).toEqual([expect.objectContaining({ sourceId: id })]);
    await expect(
      s.director.mutation(api.cashflow.markOrdersPaid, { purchaseOrderIds: [id] })
    ).rejects.toThrow("Informe o saldo do caixa antes");
    await s.balance();
    expect(await s.director.mutation(api.cashflow.markOrdersPaid, { purchaseOrderIds: [id] })).toBe(1);
    const result = await s.forecast();
    expect(result.reviewCount).toBe(0);
    expect(result.movements).toEqual([]);
    expect(result.openingCents).toBe(50_000_00);
  });

  test("as parcelas valem no lugar do prazo, e a vencida em aberto sai hoje", async () => {
    const s = await seed();
    await s.balance(50_000_00, "2027-01-04");
    const id = await s.order();
    await s.director.mutation(api.cashflow.savePlan, {
      source: { kind: "purchase_order", id },
      installments: [
        { dueOn: "2027-02-01", amountCents: 10_000_00 },
        { dueOn: "2027-01-02", amountCents: 8_000_00 },
        { dueOn: "2027-01-05", amountCents: 7_000_00, paidOn: "2027-01-05" },
      ],
      expectedUpdatedAt: null,
    });
    const result = await s.forecast();
    expect(result.movements.map((m) => [m.day, m.amountCents, m.late, m.settled])).toEqual([
      ["2027-01-05", 7_000_00, false, true],
      [TODAY, 8_000_00, true, false],
      ["2027-02-01", 10_000_00, false, false],
    ]);
    expect(result.openingCents).toBe(43_000_00);
    // O que falta parcelar não some.
    expect(result.review).toEqual([
      expect.objectContaining({ amountCents: 5_000_00, dueOn: null }),
    ]);
  });

  test("a OC emitida há mais de um ano continua enquanto tiver parcela em aberto", async () => {
    const s = await seed();
    const old = { issuedAt: at("2025-06-01") };
    const id = await s.order(old);
    const replacedId = await s.order({ ...old, number: "25.00002CO" });
    await s.order({ ...old, number: "25.00003CO", supersedesId: replacedId });
    for (const orderId of [id, replacedId]) {
      await s.director.mutation(api.cashflow.savePlan, {
        source: { kind: "purchase_order", id: orderId },
        installments: [{ dueOn: "2027-02-01", amountCents: 30_000_00 }],
        expectedUpdatedAt: null,
      });
    }
    const result = await s.forecast();
    expect(result.movements.map((m) => m.sourceId)).toEqual([id]);
    expect(result.reviewCount).toBe(0);
  });

  test("não grava por cima de parcelas que mudaram em outra tela", async () => {
    const s = await seed();
    const source = { kind: "purchase_order" as const, id: await s.order() };
    const save = (expectedUpdatedAt: number | null, paidOn?: string) =>
      s.director.mutation(api.cashflow.savePlan, {
        source,
        installments: [{ dueOn: TODAY, amountCents: 30_000_00, paidOn }],
        expectedUpdatedAt,
      });
    await save(null);
    const opened = (await s.director.query(api.cashflow.getPlan, { source })).updatedAt;
    vi.setSystemTime(Date.now() + 1000);
    await save(opened, TODAY);
    await expect(save(opened)).rejects.toThrow("mudaram em outra tela");
    const { installments } = await s.director.query(api.cashflow.getPlan, { source });
    expect(installments[0]!.paidOn).toBe(TODAY);
  });

  test("se o total baixa, as últimas parcelas em aberto encolhem até caber", async () => {
    const s = await seed();
    const id = await s.order();
    await s.director.mutation(api.cashflow.savePlan, {
      source: { kind: "purchase_order", id },
      installments: ["2027-01-10", "2027-02-10", "2027-03-10"].map((dueOn) => ({
        dueOn,
        amountCents: 10_000_00,
      })),
      expectedUpdatedAt: null,
    });
    await s.t.run((ctx) => ctx.db.patch("purchaseOrders", id, { amountCents: 14_000_00 }));
    const { movements } = await s.forecast();
    expect(movements.map((m) => [m.day, m.amountCents])).toEqual([
      ["2027-01-10", 10_000_00],
      ["2027-02-10", 4_000_00],
    ]);
    expect(movements[1]!.label).toContain("ajustada ao total atual");
  });

  test("recusa parcelas acima do valor e pagamento no futuro", async () => {
    const s = await seed();
    const source = { kind: "purchase_order" as const, id: await s.order() };
    const save = (installment: { dueOn: string; amountCents: number; paidOn?: string }) =>
      s.director.mutation(api.cashflow.savePlan, {
        source,
        installments: [installment],
        expectedUpdatedAt: null,
      });
    await expect(save({ dueOn: TODAY, amountCents: 30_000_01 })).rejects.toThrow("somam mais");
    await expect(
      save({ dueOn: TODAY, amountCents: 1, paidOn: "2027-01-07" })
    ).rejects.toThrow("ainda não chegou");
    await expect(save({ dueOn: "2027-02-30", amountCents: 1 })).rejects.toThrow("vencimento");
  });

  test("contrato de empreiteiro espera as datas; o do cliente não aceita parcelas", async () => {
    const s = await seed();
    const id = await s.t.run((ctx) =>
      ctx.db.insert("contracts", {
        projectId: s.projectId,
        contractorId: s.contractorId,
        direction: "contractor_hire",
        title: "Rede frigorígena",
        valueCents: 60_000_00,
        createdAt: 0,
      })
    );
    expect((await s.forecast()).review).toEqual([
      expect.objectContaining({
        kind: "contract",
        label: "Montagens Beta · Rede frigorígena",
        dueOn: null,
      }),
    ]);
    await s.director.mutation(api.cashflow.savePlan, {
      source: { kind: "contract", id },
      installments: [{ dueOn: "2027-01-15", amountCents: 60_000_00 }],
      expectedUpdatedAt: null,
    });
    const result = await s.forecast();
    expect(result.reviewCount).toBe(0);
    expect(result.movements.map((m) => m.day)).toEqual(["2027-01-15"]);
    await expect(
      s.director.mutation(api.cashflow.savePlan, {
        source: { kind: "contract", id: s.contractId },
        installments: [],
        expectedUpdatedAt: null,
      })
    ).rejects.toThrow("Só contrato de empreiteiro");
  });

  test("a folha sem mês aberto repete a última, sem o 13º, com encargos", async () => {
    const s = await seed();
    await s.director.mutation(api.cashflow.saveSettings, { ...settings, payrollChargesPercent: 30 });
    await payrollRun(s.t, 2026, 12, {
      totalPaymentCents: 17_000_00,
      thirteenthSecondCents: 5_000_00,
    });
    const { movements } = await s.forecast();
    // Janeiro já passou do dia 5: só os encargos do dia 20.
    expect(movements.map((m) => [m.kind, m.day, m.amountCents])).toEqual([
      ["payroll_charges", "2027-01-20", 3_000_00],
      ["payroll", "2027-02-05", 12_000_00],
      ["payroll_charges", "2027-02-20", 3_000_00],
      ["payroll", "2027-03-05", 12_000_00],
      ["payroll_charges", "2027-03-20", 3_000_00],
      ["payroll", "2027-04-05", 12_000_00],
    ]);
  });

  test("a folha paga depois do saldo pesa no dia em que foi paga", async () => {
    const s = await seed();
    await s.balance(50_000_00, "2027-01-05");
    await payrollRun(s.t, 2027, 1, { paid: true, paidAt: at(TODAY) });
    const { movements } = await s.forecast();
    expect(movements[0]).toMatchObject({
      kind: "payroll",
      day: TODAY,
      amountCents: 12_000_00,
      settled: true,
    });
    expect(movements.filter((m) => m.day.startsWith("2027-01"))).toHaveLength(1);
  });

  test("o 13º que a folha ainda não tem entra nos prazos da lei", async () => {
    const s = await seed();
    await payrollRun(s.t, 2027, 10);
    await payrollRun(s.t, 2027, 11);
    const { movements } = await s.director.query(api.cashflow.forecast, { today: "2027-10-10" });
    expect(movements.map((m) => [m.label, m.day, m.amountCents])).toEqual([
      ["Folha de nov/2027", "2027-11-05", 12_000_00],
      ["1ª parcela do 13º", "2027-11-30", 5_000_00],
      ["Folha de dez/2027 (estimada)", "2027-12-05", 12_000_00],
      ["2ª parcela do 13º", "2027-12-20", 5_000_00],
      ["Folha de jan/2028 (estimada)", "2028-01-05", 12_000_00],
    ]);
  });
});

describe("lançamentos", () => {
  const rent = {
    direction: "out" as const,
    category: "rent" as const,
    description: " Aluguel ",
    amountCents: 4_000_00,
    dueOn: "2026-11-10",
    monthly: true,
    endsOn: null,
    settledOn: null,
  };

  test("o mensal conta em cada mês, sem precisar marcar", async () => {
    const s = await seed();
    const entryId = await s.director.mutation(api.cashflow.addEntry, rent);
    expect((await s.forecast()).movements.map((m) => m.day)).toEqual([
      "2027-01-10",
      "2027-02-10",
      "2027-03-10",
    ]);
    await s.director.mutation(api.cashflow.updateEntry, {
      ...rent,
      entryId,
      endsOn: "2027-02-01",
    });
    expect((await s.forecast()).movements).toHaveLength(1);
    await s.director.mutation(api.cashflow.removeEntry, { entryId });
    expect(await s.director.query(api.cashflow.listEntries, {})).toEqual([]);
  });

  test("conta vencida em aberto não some atrás de muitas já pagas", async () => {
    const s = await seed();
    await s.t.run(async (ctx) => {
      const entry = {
        direction: "out" as const,
        category: "other" as const,
        amountCents: 100_00,
        monthly: false,
        createdAt: 0,
        createdByUserId: s.userId,
      };
      await ctx.db.insert("cashEntries", { ...entry, description: "Vencida", dueOn: "2026-12-01" });
      for (let index = 0; index < 1001; index += 1) {
        await ctx.db.insert("cashEntries", {
          ...entry,
          description: "Paga",
          dueOn: "2027-01-02",
          settledOn: "2027-01-02",
        });
      }
    });
    const { movements } = await s.forecast();
    expect(movements.map((m) => [m.label, m.day])).toEqual([["Vencida", TODAY]]);
  });

  test("recusa o que não faz sentido", async () => {
    const s = await seed();
    const add = (fields: Partial<typeof rent> & { endsOn?: string; settledOn?: string }) =>
      s.director.mutation(api.cashflow.addEntry, { ...rent, ...fields } as typeof rent);
    await expect(add({ description: " " })).rejects.toThrow("Descreva");
    await expect(add({ amountCents: 0 })).rejects.toThrow("maior que zero");
    await expect(add({ dueOn: "2027-13-01" })).rejects.toThrow("data válida");
    await expect(add({ settledOn: TODAY })).rejects.toThrow("mensal conta sozinho");
    await expect(add({ endsOn: "2026-01-01" })).rejects.toThrow("O fim não pode");
  });
});

describe("saldo e semana apertada", () => {
  test("sem saldo não há aviso; com ele, aponta a primeira semana em que falta", async () => {
    const s = await seed();
    await s.order({ amountCents: 80_000_00, expectedDeliveryAt: at("2027-01-10") });
    const alert = () => s.director.query(api.cashflow.alert, { today: TODAY });
    expect(await alert()).toBeNull();
    await s.balance();
    expect(await alert()).toMatchObject({
      status: "short",
      start: "2027-02-08",
      lowDay: "2027-02-09",
      lowCents: -30_000_00,
    });
    await s.balance(100_000_00);
    expect(await alert()).toBeNull();
    await s.director.mutation(api.cashflow.saveSettings, { ...settings, minimumCents: 20_000_01 });
    expect((await alert())?.status).toBe("short");
  });

  test("o saldo não vale para o futuro nem volta no tempo", async () => {
    const s = await seed();
    await expect(s.balance(1, "2027-01-07")).rejects.toThrow("ainda não chegou");
    await s.balance(1, "2027-01-05");
    await expect(s.balance(1, "2027-01-04")).rejects.toThrow("mais novo");
    await s.balance(-5_00, "2027-01-05");
    expect((await s.forecast()).balance).toEqual({
      day: "2027-01-05",
      balanceCents: -5_00,
      stale: false,
    });
  });

  test("aviso de segunda: só para quem vê o caixa, sem valor no texto", async () => {
    const s = await seed();
    await withUser(s.t, { clerkId: "cash_admin", roles: ["admin"] });
    const check = () => s.t.mutation(internal.cashflow.weeklyCheck, {});
    expect(await check()).toBe(0);
    await s.balance();
    expect(await check()).toBe(0);
    await s.order({ amountCents: 80_000_00, expectedDeliveryAt: at("2027-01-10") });
    expect(await check()).toBe(1);
    const read = () => s.t.run((ctx) => ctx.db.query("notifications").collect());
    expect(await read()).toEqual([
      expect.objectContaining({
        kind: "N28",
        title: "Semana apertada no caixa",
        body: "O caixa fica abaixo do mínimo em 9/fev.",
        target: "caixa",
        userId: s.userId as Id<"users">,
      }),
    ]);
    // Saldo velho entra no texto; abandonado há mais de um mês, o aviso para.
    vi.setSystemTime(at("2027-01-18"));
    await check();
    expect((await read()).at(-1)!.body).toContain("O saldo foi informado há 12 dias: atualize.");
    vi.setSystemTime(at("2027-02-15"));
    expect(await check()).toBe(0);
  });
});
