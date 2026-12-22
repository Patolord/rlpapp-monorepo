import { describe, expect, test } from "vitest";
import { api, internal } from "../convex/_generated/api";
import type { Doc, Id } from "../convex/_generated/dataModel";
import { weeklyCheckSummary } from "../convex/model/procurement/purchaseOrderWeeklyCheck";
import { setup, withUser } from "./helpers";

const DAY = 24 * 60 * 60 * 1000;
const PDF = "https://rlpeng.sharepoint.com/oc.pdf";

type OrderFields = Partial<Doc<"purchaseOrders">> & Pick<Doc<"purchaseOrders">, "number" | "status">;

async function seed() {
  const t = setup();
  const now = Date.now();
  const projects = await t.run(async (ctx) => {
    const project = (legacyNumber: number) =>
      ctx.db.insert("projects", {
        name: `Obra ${legacyNumber}`,
        slug: `obra-${legacyNumber}`,
        legacyNumber,
        floors: [],
        createdAt: now,
      });
    return { p1779: await project(1779), p1766: await project(1766) };
  });
  const insertOrders = (orders: (OrderFields & { projectId?: Id<"projects"> })[]) =>
    t.run(async (ctx) => {
      for (const order of orders) {
        await ctx.db.insert("purchaseOrders", {
          projectId: projects.p1779,
          amountCents: 100_000,
          issuedAt: now - 30 * DAY,
          pdfSharePointUrl: PDF,
          createdAt: now,
          ...order,
        });
      }
    });

  const buyer = await withUser(t, { clerkId: "wc_buyer", roles: ["compras"] });
  const admin = await withUser(t, { clerkId: "wc_admin", roles: ["admin"] });
  const engineer = await withUser(t, { clerkId: "wc_eng", roles: ["engenharia"] });
  // Ajustes individuais: engenheiro que emite OCs e comprador que não emite.
  const grantedEngineer = await withUser(t, {
    clerkId: "wc_eng_granted",
    roles: ["engenharia"],
    permissionGrants: ["compras.write"],
  });
  const deniedBuyer = await withUser(t, {
    clerkId: "wc_buyer_denied",
    roles: ["compras"],
    permissionDenials: ["compras.write"],
  });
  const inactiveBuyer = await withUser(t, {
    clerkId: "wc_buyer_off",
    roles: ["compras"],
    isActive: false,
  });
  return {
    t,
    now,
    projects,
    insertOrders,
    buyer,
    admin,
    engineer,
    grantedEngineer,
    deniedBuyer,
    inactiveBuyer,
  };
}

describe("purchaseOrders: conferência semanal (N23)", () => {
  test("avisa quem tem compras.write, com as contagens e a fila de mais OCs", async () => {
    const s = await seed();
    await s.insertOrders([
      // Paradas aguardando autorização há mais de 7 dias: 2 (a de ontem não conta).
      { number: "26.00001CO", status: "awaiting_authorization" },
      { number: "26.00002CO", status: "awaiting_authorization" },
      { number: "26.00003CO", status: "awaiting_authorization", issuedAt: s.now - DAY },
      // Entrega atrasada: 1.
      { number: "26.00004CO", status: "authorized", expectedDeliveryAt: s.now - 2 * DAY },
      // Entregue há 10 dias sem NF: 1; a com NF não conta.
      { number: "26.00005CO", status: "delivered", deliveredAt: s.now - 10 * DAY },
      {
        number: "26.00006CO",
        status: "delivered",
        deliveredAt: s.now - 10 * DAY,
        invoiceNumber: "123",
      },
      // Sem PDF: 1 (rascunho não conta).
      { number: "26.00007CO", status: "authorized", pdfSharePointUrl: undefined },
      { number: "26.00008CO", status: "draft", pdfSharePointUrl: undefined },
      // O mesmo número em outra obra, faturada e completa: só o número repetido.
      {
        number: "26.00006CO",
        projectId: s.projects.p1766,
        status: "invoiced",
        deliveredAt: s.now - 10 * DAY,
        invoiceNumber: "456",
      },
    ]);

    const result = await s.t.mutation(internal.purchaseOrders.weeklyCheck, {});
    expect(result).toEqual({
      awaitingAuthorization: 2,
      overdueDeliveries: 1,
      deliveredWithoutInvoice: 1,
      missingPdf: 1,
      sharedNumbers: 1,
      notified: 3,
    });

    for (const client of [s.buyer, s.admin, s.grantedEngineer]) {
      const inbox = await client.query(api.notifications.listMine, {});
      expect(inbox).toHaveLength(1);
      expect(inbox[0]).toMatchObject({
        kind: "N23",
        category: "compras_estoque",
        title: "Conferência das OCs",
        body: "2 aguardando autorização, 1 entrega atrasada, 1 sem NF, 1 sem PDF e 1 número em mais de uma obra.",
        target: "ordens_compra",
        params: { fila: "awaiting_authorization" },
        projectId: null,
      });
    }
    for (const client of [s.engineer, s.deniedBuyer]) {
      expect(await client.query(api.notifications.unreadCount, {})).toBe(0);
    }
    const all = await s.t.run((ctx) => ctx.db.query("notifications").collect());
    expect(all).toHaveLength(3);
  });

  test("sem nada a resolver, ninguém é avisado", async () => {
    const s = await seed();
    await s.insertOrders([
      { number: "26.00001CO", status: "awaiting_authorization", issuedAt: s.now - DAY },
      {
        number: "26.00002CO",
        status: "invoiced",
        deliveredAt: s.now - 10 * DAY,
        invoiceNumber: "123",
      },
      { number: "26.00003CO", status: "draft", pdfSharePointUrl: undefined },
      { number: "26.00004CO", status: "cancelled", pdfSharePointUrl: undefined },
    ]);

    const result = await s.t.mutation(internal.purchaseOrders.weeklyCheck, {});
    expect(result).toEqual({
      awaitingAuthorization: 0,
      overdueDeliveries: 0,
      deliveredWithoutInvoice: 0,
      missingPdf: 0,
      sharedNumbers: 0,
      notified: 0,
    });
    const all = await s.t.run((ctx) => ctx.db.query("notifications").collect());
    expect(all).toHaveLength(0);
  });
});

describe("weeklyCheckSummary", () => {
  const zero = {
    awaitingAuthorization: 0,
    overdueDeliveries: 0,
    deliveredWithoutInvoice: 0,
    missingPdf: 0,
    sharedNumbers: 0,
  };

  test("nada a resolver: sem aviso", () => {
    expect(weeklyCheckSummary(zero)).toBeNull();
  });

  test("abre a fila com mais OCs e usa o plural", () => {
    expect(
      weeklyCheckSummary({ ...zero, awaitingAuthorization: 3, overdueDeliveries: 5, deliveredWithoutInvoice: 4 })
    ).toEqual({
      title: "Conferência das OCs",
      body: "3 aguardando autorização, 5 entregas atrasadas e 4 sem NF.",
      queue: "overdue_delivery",
    });
    expect(weeklyCheckSummary({ ...zero, deliveredWithoutInvoice: 2, sharedNumbers: 2 })).toMatchObject({
      body: "2 sem NF e 2 números em mais de uma obra.",
      queue: "without_invoice",
    });
  });

  test("sem PDF e número repetido sozinhos não avisam (duram semanas); lista cheia é 100+", () => {
    expect(weeklyCheckSummary({ ...zero, missingPdf: 100, sharedNumbers: 3 })).toBeNull();
    expect(weeklyCheckSummary({ ...zero, awaitingAuthorization: 1, missingPdf: 100 })).toEqual({
      title: "Conferência das OCs",
      body: "1 aguardando autorização e 100+ sem PDF.",
      queue: "awaiting_authorization",
    });
  });
});
