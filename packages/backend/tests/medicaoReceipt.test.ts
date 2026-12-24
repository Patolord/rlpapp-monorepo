import { describe, expect, test } from "vitest";
import { api } from "../convex/_generated/api";
import { setup, withUser } from "./helpers";

const T0 = Date.UTC(2026, 5, 10, 15);

async function seed() {
  const t = setup();
  const admin = await withUser(t, { clerkId: "admin", name: "Admin", roles: ["admin"] });
  // Lança e fatura medições, mas não aprova.
  const biller = await withUser(t, {
    clerkId: "biller",
    name: "Faturamento",
    roles: [],
    permissionGrants: ["obras.read", "contratos.read", "medicoes.read", "medicoes.write"],
  });
  const contractId = await t.run(async (ctx) => {
    const customerId = await ctx.db.insert("customers", {
      name: "Construtora Alfa",
      nameNormalized: "construtora alfa",
      active: true,
      createdAt: T0,
    });
    const projectId = await ctx.db.insert("projects", {
      name: "Obra",
      slug: "obra",
      customerId,
      floors: [],
      createdAt: T0,
    });
    return await ctx.db.insert("contracts", {
      title: "Climatização",
      direction: "client_sale",
      projectId,
      customerId,
      valueCents: 100_000,
      createdAt: T0,
    });
  });
  const medicaoId = await admin.mutation(api.medicoes.createMedicao, {
    contractId,
    basis: "valor_fixo",
    amountCents: 50_000,
    referenceDate: T0,
  });
  const receipt = { medicaoId, receivedAt: T0, receivedCents: 50_000 };
  const approve = () =>
    admin.mutation(api.medicoes.setMedicaoStatus, { medicaoId, status: "aprovada" });
  const read = async () => ({
    medicao: (await t.run((ctx) => ctx.db.get("medicoes", medicaoId)))!,
    paidCents: (await admin.query(api.medicoes.getOverview, {}))[0]!.pagoCents,
  });
  return { t, admin, biller, contractId, medicaoId, receipt, approve, read };
}

describe("recebimento e status da medição", () => {
  test("rascunho não recebe, nem na criação", async () => {
    const { admin, contractId, medicaoId, receipt, read } = await seed();
    await expect(admin.mutation(api.medicoes.setBilling, receipt)).rejects.toThrow(
      "aprove-a antes de registrar o recebimento"
    );
    await expect(
      admin.mutation(api.medicoes.createMedicao, {
        contractId,
        basis: "valor_fixo",
        amountCents: 10_000,
        referenceDate: T0,
        receivedAt: T0,
      })
    ).rejects.toThrow("depois de aprová-la");
    // A nota continua valendo em qualquer status.
    await admin.mutation(api.medicoes.setBilling, { medicaoId, invoiceNumber: "101" });
    expect((await read()).medicao).toMatchObject({ status: "rascunho", invoiceNumber: "101" });
  });

  test("receber uma medição aprovada a marca como paga e soma no total pago", async () => {
    const { admin, receipt, approve, read } = await seed();
    await approve();
    await admin.mutation(api.medicoes.setBilling, receipt);
    const { medicao, paidCents } = await read();
    expect(medicao).toMatchObject({ status: "paga", receivedAt: T0, receivedCents: 50_000 });
    expect(medicao.paidAt).toBeDefined();
    expect(paidCents).toBe(50_000);
  });

  test("quem não aprova não marca como paga pelo recebimento", async () => {
    const { admin, biller, medicaoId, receipt, approve, read } = await seed();
    await approve();
    await expect(biller.mutation(api.medicoes.setBilling, receipt)).rejects.toThrow(
      "Peça a quem tem a permissão de aprovar medições"
    );
    await biller.mutation(api.medicoes.setBilling, { medicaoId, invoiceNumber: "102" });
    expect((await read()).medicao).toMatchObject({ status: "aprovada", invoiceNumber: "102" });

    // Depois de paga, acertar o valor recebido não muda status nenhum.
    await admin.mutation(api.medicoes.setMedicaoStatus, { medicaoId, status: "paga" });
    await biller.mutation(api.medicoes.setBilling, receipt);
    expect((await read()).medicao).toMatchObject({ status: "paga", receivedCents: 50_000 });
  });

  test("voltar de paga para aprovada apaga o recebimento", async () => {
    const { admin, medicaoId, receipt, approve, read } = await seed();
    await approve();
    await admin.mutation(api.medicoes.setBilling, receipt);
    await approve();
    const { medicao, paidCents } = await read();
    expect(medicao.status).toBe("aprovada");
    expect(medicao.paidAt).toBeUndefined();
    expect(medicao.receivedAt).toBeUndefined();
    expect(medicao.receivedCents).toBeUndefined();
    expect(paidCents).toBe(0);
  });
});
