import { describe, expect, test } from "vitest";
import { api } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { setup, withUser } from "./helpers";

/** Meio-dia em Brasília (UTC-3) como instante UTC. */
const brt = (y: number, m: number, d: number) => Date.UTC(y, m - 1, d, 15);

async function seed() {
  const t = setup();
  const p1779 = await t.run((ctx) =>
    ctx.db.insert("projects", {
      name: "Obra 1779",
      slug: "obra-1779",
      legacyNumber: 1779,
      floors: [],
      createdAt: brt(2025, 1, 1),
    })
  );
  const buyer = await withUser(t, { clerkId: "buyer_1", name: "Ana Compras", roles: ["compras"] });
  // Compras com o ajuste individual para autorizar OCs.
  const approver = await withUser(t, {
    clerkId: "approver_1",
    name: "Bruno Gerente",
    roles: ["compras"],
    permissionGrants: ["compras.autorizar"],
  });
  return { t, ids: { p1779 }, buyer, approver };
}

/** Número com o prefixo do ano corrente em Brasília. */
const numberFor = (sequence: number) =>
  `${String(new Date(Date.now() - 3 * 3_600_000).getUTCFullYear()).slice(2)}.${sequence}CO`;

describe("editar a OC segue o mesmo fluxo do setStatus", () => {
  const order = (projectId: Id<"projects">, issuedAt = Date.now() - 60_000) => ({
    projectId,
    supplierNameRaw: "Dufrio",
    amountCents: 10_000,
    billing: "rlp" as const,
    issuedAt,
  });

  test("NF num rascunho não fatura a OC, nem para quem pode autorizar", async () => {
    const { t, ids, approver } = await seed();
    const { purchaseOrderId } = await approver.mutation(api.purchaseOrders.create, {
      ...order(ids.p1779),
      number: numberFor(37002),
      status: "draft",
    });
    await expect(
      approver.mutation(api.purchaseOrders.update, { purchaseOrderId, invoiceNumber: "501" })
    ).rejects.toThrow(/sem passar por .*Autorizada.* e .*Entregue/);
    const saved = await t.run((ctx) => ctx.db.get("purchaseOrders", purchaseOrderId));
    expect(saved).toMatchObject({ status: "draft" });
    expect(saved?.invoiceNumber).toBeUndefined();
  });

  test("NF numa OC autorizada pede a entrega; com a data dela, avança os dois passos", async () => {
    const { t, ids, approver, buyer } = await seed();
    const { purchaseOrderId } = await approver.mutation(api.purchaseOrders.create, {
      ...order(ids.p1779),
      number: numberFor(37002),
      status: "authorized",
    });
    await expect(
      buyer.mutation(api.purchaseOrders.update, { purchaseOrderId, invoiceNumber: "502" })
    ).rejects.toThrow(/sem passar por \W*Entregue/);
    await buyer.mutation(api.purchaseOrders.update, {
      purchaseOrderId,
      invoiceNumber: "502",
      deliveredAt: Date.now(),
    });
    const saved = await t.run((ctx) => ctx.db.get("purchaseOrders", purchaseOrderId));
    expect(saved?.status).toBe("invoiced");
  });

  test("OC nova já faturada precisa da autorização e da entrega", async () => {
    const { ids, approver } = await seed();
    await expect(
      approver.mutation(api.purchaseOrders.create, {
        ...order(ids.p1779),
        number: numberFor(37003),
        invoiceNumber: "503",
      })
    ).rejects.toThrow(/sem passar por .*Autorizada.* e .*Entregue/);
  });

  test("a carga não cancela uma OC faturada: mantém e avisa", async () => {
    const { t, ids, buyer } = await seed();
    const row = { ...order(ids.p1779, brt(2026, 3, 10)), number: "26.37001CO" };
    const { purchaseOrderId } = await buyer.mutation(api.purchaseOrders.upsert, {
      ...row,
      invoiceNumber: "504",
    });
    const { warnings } = await buyer.mutation(api.purchaseOrders.upsert, {
      ...row,
      status: "cancelled",
    });
    expect(warnings.join()).toContain('Status "Cancelada" ignorado');
    const saved = await t.run((ctx) => ctx.db.get("purchaseOrders", purchaseOrderId));
    expect(saved?.status).toBe("invoiced");
  });

  test("status informado sem data registra agora; o dado de um passo dado não se apaga", async () => {
    const { t, ids, approver } = await seed();
    const { purchaseOrderId } = await approver.mutation(api.purchaseOrders.create, {
      ...order(ids.p1779),
      number: numberFor(37004),
      status: "authorized",
    });
    const read = () => t.run((ctx) => ctx.db.get("purchaseOrders", purchaseOrderId));
    expect((await read())?.authorizedAt).toBeDefined();
    await expect(
      approver.mutation(api.purchaseOrders.update, { purchaseOrderId, authorizedAt: null })
    ).rejects.toThrow(/para apagar o registro de .*Autorizada.*, volte o status/);

    // Voltar o status apaga o registro do passo desfeito.
    await approver.mutation(api.purchaseOrders.setStatus, {
      purchaseOrderId,
      status: "awaiting_authorization",
    });
    expect(await read()).toMatchObject({ status: "awaiting_authorization" });
    expect((await read())?.authorizedAt).toBeUndefined();
  });

  test("um rascunho não guarda a data de uma entrega", async () => {
    const { ids, approver } = await seed();
    await expect(
      approver.mutation(api.purchaseOrders.create, {
        ...order(ids.p1779),
        number: numberFor(37005),
        status: "draft",
        deliveredAt: Date.now(),
      })
    ).rejects.toThrow(/já são de .*Entregue.*, mas o status informado é .*Rascunho/);
  });
});
