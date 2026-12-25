import type { FunctionArgs } from "convex/server";
import { describe, expect, test } from "vitest";
import { api } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { setup, withUser } from "./helpers";

type PublishArgs = FunctionArgs<typeof api.takeoffs.publishFromDesktop>;
type ApproveArgs = FunctionArgs<typeof api.clientProposals.approve>;

const SHEETS = [
  {
    name: "Exaustão",
    bdi: 1.5,
    extrasPct: 5,
    materialCents: 60_000,
    laborCents: 40_000,
    extrasEachCents: 5_000,
    totalCents: 115_000,
    proposalCents: 172_500,
  },
  {
    name: "Pressurização",
    bdi: 1.5,
    extrasPct: 0,
    materialCents: 30_000,
    laborCents: 10_000,
    extrasEachCents: 0,
    totalCents: 40_000,
    proposalCents: 60_000,
  },
];

const line = (id: string, fields: Partial<PublishArgs["lines"][number]> = {}) => ({
  externalLineId: id,
  rawDescription: "Duto girotubo 200",
  quantity: 10,
  unit: "m",
  estimatedUnitPriceCents: 1_000,
  laborUnitPriceCents: 500,
  materialTotalCents: 10_000,
  laborTotalCents: 5_000,
  section: "Térreo",
  sheet: "Exaustão",
  ...fields,
});

const LINES = [
  line("a"),
  line("b", { section: "1º Pavimento", quantity: 5, materialTotalCents: 5_000 }),
  line("c", { rawDescription: "Grelha 300x200", unit: "un", quantity: 4, materialTotalCents: 8_000 }),
  line("d", { rawDescription: "Ventilador", unit: "un", quantity: 1, sheet: "Pressurização" }),
];

async function seed() {
  const t = setup();
  const director = await withUser(t, { clerkId: "director", roles: ["director"], name: "Dir. Lia" });
  const buyer = await withUser(t, { clerkId: "buyer", role: "operator", department: "compras" });
  const customerId = await t.run((ctx) =>
    ctx.db.insert("customers", {
      name: "Construtora Horizonte",
      nameNormalized: "construtora horizonte",
      active: true,
      createdAt: 1,
    })
  );
  const publish = (overrides: Partial<PublishArgs> = {}) =>
    director.mutation(api.takeoffs.publishFromDesktop, {
      externalId: "desk-1",
      name: "Edifício Aurora",
      meta: {
        proposalNumber: "4021",
        client: "CONSTRUTORA HORIZONTE",
        site: "Edifício Aurora",
        sheets: SHEETS,
      },
      lines: LINES,
      ...overrides,
    });
  const { takeoffId } = await publish();
  const args = (overrides: Partial<ApproveArgs> = {}): ApproveArgs => ({
    takeoffId,
    target: { kind: "new", name: "Edifício Aurora", legacyNumber: 1800, customerId },
    contract: { kind: "base" },
    sheets: SHEETS.map((sheet) => ({ name: sheet.name, saleCents: sheet.proposalCents })),
    ...overrides,
  });
  const approve = (overrides: Partial<ApproveArgs> = {}) =>
    director.mutation(api.clientProposals.approve, args(overrides));
  return { t, director, buyer, customerId, takeoffId, publish, approve, args };
}

const orderFields = (projectId: Id<"projects">) => ({
  projectId,
  description: "Dutos",
  supplierNameRaw: "Dutos Paulista",
  amountCents: 9_000,
  issuedAt: Date.UTC(2026, 11, 1),
  billing: "rlp" as const,
  deliveryLocation: "obra" as const,
});

const DUCT = { sheet: "Exaustão", description: "Duto girotubo 200", unit: "m" };

describe("proposta ao cliente", () => {
  test("o orçamento publicado sem obra é uma proposta aberta, com o cliente reconhecido", async () => {
    const { t, director, takeoffId, customerId } = await seed();
    expect(await director.query(api.clientProposals.list, {})).toMatchObject([
      { takeoffId, stage: "open", totalCents: 232_500, proposalNumber: "4021" },
    ]);
    expect(await director.query(api.clientProposals.get, { takeoffId })).toMatchObject({
      sheets: [{ discipline: "exhaust" }, { discipline: "pressurization" }],
      approval: null,
      suggestion: { legacyNumber: 1, customerId },
    });
    // A Compras só é avisada quando o cliente aprova.
    expect(await t.run((ctx) => ctx.db.query("notifications").collect())).toEqual([]);
  });

  test("a proposta nova parte das condições da última salva", async () => {
    const { director, takeoffId, publish } = await seed();
    await director.mutation(api.clientProposals.saveTerms, {
      takeoffId,
      terms: { paymentTerms: " 30/60/90 dias ", notes: "  " },
    });
    const other = await publish({ externalId: "desk-2" });
    expect(
      await director.query(api.clientProposals.get, { takeoffId: other.takeoffId })
    ).toMatchObject({ terms: { paymentTerms: "30/60/90 dias" }, termsSuggested: true });
    expect(await director.query(api.clientProposals.get, { takeoffId })).toMatchObject({
      termsSuggested: false,
    });
  });
});

describe("aprovação", () => {
  test("cria obra, contrato, custo por disciplina, serviços de campo e lista de compras", async () => {
    const { t, director, buyer, takeoffId, approve, customerId } = await seed();
    const result = await approve({ retentionPercent: 5, contractNumber: "CT-9" });
    expect(result).toMatchObject({ disciplinesCreated: 2, shoppingItems: 3 });

    const { projectId } = result;
    const stored = await t.run(async (ctx) => ({
      project: await ctx.db.get("projects", projectId),
      contract: await ctx.db.get("contracts", result.contractId!),
      services: await ctx.db.query("contractServiceItems").collect(),
      budget: await ctx.db.query("projectBudgets").unique(),
      takeoff: await ctx.db.get("takeoffs", takeoffId),
      items: await ctx.db.query("takeoffItems").collect(),
      notifications: await ctx.db.query("notifications").collect(),
    }));
    expect(stored.project).toMatchObject({ legacyNumber: 1800, customerId, prcNumber: "4021" });
    // Material na proporção do custo: 60% de 172.500 + 75% de 60.000.
    expect(stored.contract).toMatchObject({
      direction: "client_sale",
      valueCents: 232_500,
      materialsValueCents: 148_500,
      laborValueCents: 84_000,
      retentionPercent: 5,
      contractNumber: "CT-9",
      externalId: "4021",
    });
    expect(stored.services.map((s) => [s.description, s.valueCents])).toEqual([
      ["Exaustão", 172_500],
      ["Pressurização", 60_000],
    ]);
    expect(stored.budget).toMatchObject({
      materialCents: 90_000,
      laborCents: 50_000,
      otherCents: 15_000,
      takeoffId,
    });
    expect(stored.budget?.taxPercent).toBeUndefined();
    expect(stored.takeoff).toMatchObject({ status: "approved", projectId });
    expect(stored.items.every((item) => item.projectId === projectId)).toBe(true);
    expect(stored.notifications).toHaveLength(1);

    expect(await buyer.query(api.purchaseOrders.shoppingList, { projectId })).toMatchObject({
      items: [
        { description: "Duto girotubo 200", plannedQuantity: 15, plannedCents: 15_000 },
        { description: "Grelha 300x200", plannedQuantity: 4 },
        { description: "Ventilador", sheet: "Pressurização" },
      ],
      unapprovedSheets: [],
    });
    expect(await director.query(api.clientProposals.get, { takeoffId })).toMatchObject({
      stage: "approved",
      approval: { approvedByName: "Dir. Lia", budgetChanged: false },
    });
  });

  test("só parte aprovada e com desconto: o resto não vira contrato, custo nem compra", async () => {
    const { t, director, approve } = await seed();
    const { projectId } = await approve({
      sheets: [{ name: "Exaustão", saleCents: 150_000 }],
      materialsValueCents: 100_000,
    });
    const contract = await t.run((ctx) => ctx.db.query("contracts").unique());
    expect(contract).toMatchObject({ valueCents: 150_000, laborValueCents: 50_000 });
    const list = await director.query(api.purchaseOrders.shoppingList, { projectId });
    expect(list.unapprovedSheets).toEqual(["Pressurização"]);
    expect(list.items.map((item) => item.sheet)).toEqual(["Exaustão", "Exaustão"]);
    expect(await director.query(api.projectResults.byDiscipline, { projectId })).toEqual([
      {
        discipline: "exhaust",
        sheets: ["Exaustão"],
        saleCents: 150_000,
        materialCents: 60_000,
        laborCents: 40_000,
        otherCents: 15_000,
        orderedCents: 0,
      },
    ]);
  });

  test("aditivo numa obra existente soma ao custo já orçado", async () => {
    const { t, publish, approve } = await seed();
    const first = await approve();
    const { takeoffId } = await publish({ externalId: "desk-2" });
    const second = await approve({
      takeoffId,
      target: { kind: "existing", projectId: first.projectId },
      contract: { kind: "addendum", parentContractId: first.contractId! },
    });
    // As disciplinas de campo já existiam.
    expect(second).toMatchObject({ projectId: first.projectId, disciplinesCreated: 0 });
    const budget = await t.run((ctx) => ctx.db.query("projectBudgets").unique());
    expect(budget).toMatchObject({ materialCents: 180_000, laborCents: 100_000 });
  });

  test("recusa segundo contrato base e não deixa nada pela metade", async () => {
    const { t, publish, approve } = await seed();
    const first = await approve();
    const { takeoffId } = await publish({ externalId: "desk-2" });
    await expect(
      approve({ takeoffId, target: { kind: "existing", projectId: first.projectId } })
    ).rejects.toThrow("já tem contrato");
    expect(await t.run((ctx) => ctx.db.get("takeoffs", takeoffId))).toMatchObject({
      status: expect.not.stringMatching("approved"),
    });
  });

  test("recusa aprovar duas vezes, aba que não existe e valor zerado", async () => {
    const { approve } = await seed();
    await expect(approve({ sheets: [{ name: "VRF", saleCents: 1 }] })).rejects.toThrow("VRF");
    await expect(approve({ sheets: [{ name: "Exaustão", saleCents: 0 }] })).rejects.toThrow("valor");
    await expect(approve({ sheets: [] })).rejects.toThrow("pelo menos uma");
    await approve();
    await expect(approve()).rejects.toThrow("já foi aprovada");
  });

  test("pede contratos.write e obras.gestao", async () => {
    const { t, buyer, args } = await seed();
    await expect(buyer.mutation(api.clientProposals.approve, args())).rejects.toThrow();
    const contractsOnly = await withUser(t, {
      clerkId: "contracts",
      roles: [],
      permissionGrants: ["contratos.read", "contratos.write"],
    });
    await expect(contractsOnly.mutation(api.clientProposals.approve, args())).rejects.toThrow();
    expect(await t.run((ctx) => ctx.db.query("projects").collect())).toEqual([]);
  });

  test("depois de aprovado, o orçamento não é removido nem muda de obra, e avisa se mudou", async () => {
    const { t, director, takeoffId, publish, approve } = await seed();
    await approve();
    const otherId = await t.run((ctx) =>
      ctx.db.insert("projects", { name: "Outra", floors: [], createdAt: 1 })
    );
    await expect(publish({ projectId: otherId })).rejects.toThrow("não muda de obra");
    await expect(
      director.mutation(api.takeoffs.removeFromDesktop, { externalId: "desk-1" })
    ).rejects.toThrow("não pode ser removido");
    await t.run(async (ctx) => {
      const proposal = (await ctx.db.query("clientProposals").unique())!;
      await ctx.db.patch("clientProposals", proposal._id, {
        approval: { ...proposal.approval!, approvedAt: 1 },
      });
    });
    await publish();
    expect(await director.query(api.clientProposals.get, { takeoffId })).toMatchObject({
      stage: "approved",
      approval: { budgetChanged: true },
    });
  });
});

describe("desfazer aprovação", () => {
  test("devolve tudo e deixa aprovar de novo com o mesmo número de obra", async () => {
    const { t, director, takeoffId, approve } = await seed();
    const before = await t.run((ctx) => ctx.db.get("takeoffs", takeoffId));
    const { projectId } = await approve();
    expect(await director.query(api.clientProposals.get, { takeoffId })).toMatchObject({
      approval: { undoBlocker: null },
    });
    await director.mutation(api.clientProposals.undoApprove, { takeoffId });

    const stored = await t.run(async (ctx) => ({
      project: await ctx.db.get("projects", projectId),
      contracts: await ctx.db.query("contracts").collect(),
      services: await ctx.db.query("contractServiceItems").collect(),
      sheets: await ctx.db.query("projectDisciplineBudgets").collect(),
      budget: await ctx.db.query("projectBudgets").unique(),
      takeoff: await ctx.db.get("takeoffs", takeoffId),
      items: await ctx.db.query("takeoffItems").collect(),
      notifications: await ctx.db.query("notifications").collect(),
    }));
    expect(stored.project).toMatchObject({ status: "archived" });
    expect(stored).toMatchObject({ contracts: [], services: [], sheets: [] });
    expect(stored.budget?.materialCents).toBeUndefined();
    expect(stored.takeoff?.projectId).toBeUndefined();
    expect(stored.takeoff?.status).toBe(before?.status);
    expect(stored.items.some((item) => item.projectId)).toBe(false);
    expect(stored.notifications).toHaveLength(2);
    expect(await director.query(api.clientProposals.get, { takeoffId })).toMatchObject({
      stage: "open",
      approval: null,
    });

    const again = await approve();
    expect(again.projectId).not.toBe(projectId);
    expect(again).toMatchObject({ disciplinesCreated: 2, shoppingItems: 3 });
  });

  test("na obra que já existia, tira só o que o aditivo levou", async () => {
    const { t, director, publish, approve } = await seed();
    const first = await approve();
    const { takeoffId } = await publish({ externalId: "desk-2" });
    await approve({
      takeoffId,
      target: { kind: "existing", projectId: first.projectId },
      contract: { kind: "addendum", parentContractId: first.contractId! },
    });
    // Alguém corrigiu a mão de obra depois: o número da pessoa fica.
    await t.run(async (ctx) => {
      const budget = (await ctx.db.query("projectBudgets").unique())!;
      await ctx.db.patch("projectBudgets", budget._id, { laborCents: 77_000, taxPercent: 8 });
    });
    await director.mutation(api.clientProposals.undoApprove, { takeoffId });
    const stored = await t.run(async (ctx) => ({
      project: await ctx.db.get("projects", first.projectId),
      contracts: await ctx.db.query("contracts").collect(),
      sheets: await ctx.db.query("projectDisciplineBudgets").collect(),
      budget: await ctx.db.query("projectBudgets").unique(),
    }));
    expect(stored.project).toMatchObject({ legacyNumber: 1800, status: "planning" });
    expect(stored.contracts.map((contract) => contract._id)).toEqual([first.contractId]);
    expect(stored.sheets).toHaveLength(2);
    expect(stored.budget).toMatchObject({
      materialCents: 90_000,
      laborCents: 77_000,
      taxPercent: 8,
    });
  });

  test("a aprovação mais antiga da obra espera a mais nova ser desfeita", async () => {
    const { director, takeoffId, publish, approve } = await seed();
    const first = await approve();
    const second = await publish({ externalId: "desk-2" });
    await approve({
      takeoffId: second.takeoffId,
      target: { kind: "existing", projectId: first.projectId },
      contract: { kind: "none" },
    });
    const undo = (id: Id<"takeoffs">) =>
      director.mutation(api.clientProposals.undoApprove, { takeoffId: id });
    await expect(undo(takeoffId)).rejects.toThrow("desfaça aquele primeiro");
    await undo(second.takeoffId);
    await undo(takeoffId);
  });

  test("OC impede; cancelada, não", async () => {
    const { t, director, takeoffId, approve } = await seed();
    const { projectId } = await approve();
    const { purchaseOrderId } = await director.mutation(api.purchaseOrders.create, {
      ...orderFields(projectId),
      number: "26.40000CO",
    });
    const undo = () => director.mutation(api.clientProposals.undoApprove, { takeoffId });
    await expect(undo()).rejects.toThrow("OC 26.40000CO");
    expect(await director.query(api.clientProposals.get, { takeoffId })).toMatchObject({
      approval: { undoBlocker: expect.stringContaining("26.40000CO") },
    });
    await t.run((ctx) => ctx.db.patch("purchaseOrders", purchaseOrderId, { status: "cancelled" }));
    await undo();
  });

  test("medição, pedido de material, despesa e serviço de campo impedem", async () => {
    const { t, director, takeoffId, approve } = await seed();
    const { projectId, contractId } = await approve();
    const userId = await t.run(async (ctx) => (await ctx.db.query("users").first())!._id);
    const undo = () => director.mutation(api.clientProposals.undoApprove, { takeoffId });
    const now = Date.now();

    const measurement = await t.run((ctx) =>
      ctx.db.insert("medicoes", {
        projectId,
        contractId: contractId!,
        sequence: 1,
        basis: "valor_fixo",
        amountCents: 1,
        status: "rascunho",
        referenceDate: now,
        createdBy: userId,
        createdAt: now,
      })
    );
    await expect(undo()).rejects.toThrow("medição");
    await t.run((ctx) => ctx.db.delete("medicoes", measurement));

    const request = await t.run((ctx) =>
      ctx.db.insert("inventoryRequests", {
        projectId,
        status: "pending",
        requestedByUserId: userId,
        createdAt: now,
        updatedAt: now,
      })
    );
    await expect(undo()).rejects.toThrow("pedido de material");
    await t.run((ctx) => ctx.db.delete("inventoryRequests", request));

    const expense = await t.run((ctx) =>
      ctx.db.insert("projectExpenses", {
        projectId,
        category: "freight",
        description: "Frete",
        amountCents: 1,
        incurredAt: now,
        createdAt: now,
        createdByUserId: userId,
      })
    );
    await expect(undo()).rejects.toThrow("despesa");
    await t.run((ctx) => ctx.db.delete("projectExpenses", expense));

    await t.run(async (ctx) => {
      const discipline = (await ctx.db.query("projectDisciplines").first())!;
      await ctx.db.insert("serviceStages", {
        projectId,
        disciplineId: discipline._id,
        locationKey: "",
        description: "Suportes",
        outcome: "continues",
        participantIds: [userId],
        photoIds: [],
        createdByUserId: userId,
        createdAt: now,
      });
    });
    await expect(undo()).rejects.toThrow("equipe de campo");
  });

  test("pede as mesmas permissões e uma proposta aprovada", async () => {
    const { t, director, takeoffId, approve } = await seed();
    await expect(
      director.mutation(api.clientProposals.undoApprove, { takeoffId })
    ).rejects.toThrow("não está aprovada");
    await approve();
    const contractsOnly = await withUser(t, {
      clerkId: "contracts",
      roles: [],
      permissionGrants: ["contratos.read", "contratos.write"],
    });
    await expect(
      contractsOnly.mutation(api.clientProposals.undoApprove, { takeoffId })
    ).rejects.toThrow();
  });
});

describe("lista de compras", () => {
  test("a OC baixa o saldo; cancelar ou excluir devolve", async () => {
    const { t, director, approve } = await seed();
    const { projectId } = await approve();
    const { purchaseOrderId } = await director.mutation(api.purchaseOrders.create, {
      ...orderFields(projectId),
      number: "26.40000CO",
      status: "draft",
      lines: [{ ...DUCT, quantity: 6 }],
    });
    const duct = async () =>
      (await director.query(api.purchaseOrders.shoppingList, { projectId })).items[0]!;
    expect(await duct()).toMatchObject({
      plannedQuantity: 15,
      orderedQuantity: 6,
      orders: [{ number: "26.40000CO" }],
    });
    await director.mutation(api.purchaseOrders.remove, { purchaseOrderId });
    expect(await duct()).toMatchObject({ orderedQuantity: 0, orders: [] });
    expect(await t.run((ctx) => ctx.db.query("purchaseOrderLines").collect())).toEqual([]);
  });

  test("a OC reemitida leva os itens da original", async () => {
    const { t, director, approve } = await seed();
    const { projectId } = await approve();
    await t.run(async (ctx) => {
      const order = { projectId, amountCents: 1, issuedAt: 1, createdAt: 1 };
      const original = await ctx.db.insert("purchaseOrders", {
        ...order,
        number: "1",
        status: "cancelled",
      });
      await ctx.db.insert("purchaseOrderLines", {
        purchaseOrderId: original,
        itemKey: "exaustao|duto girotubo 200|m",
        ...DUCT,
        quantity: 15,
      });
      await ctx.db.insert("purchaseOrders", {
        ...order,
        number: "2",
        status: "authorized",
        supersedesId: original,
      });
    });
    const { items } = await director.query(api.purchaseOrders.shoppingList, { projectId });
    expect(items[0]).toMatchObject({ orderedQuantity: 15, orders: [{ number: "2" }] });
  });

  test("recusa quantidade zerada e item repetido", async () => {
    const { director, approve } = await seed();
    const { projectId } = await approve();
    const create = (quantities: number[]) =>
      director.mutation(api.purchaseOrders.create, {
        ...orderFields(projectId),
        number: "26.40000CO",
        lines: quantities.map((quantity) => ({ ...DUCT, quantity })),
      });
    await expect(create([0])).rejects.toThrow("quanto comprar");
    await expect(create([1, 2])).rejects.toThrow("repetido");
  });
});
