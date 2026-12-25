import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "../convex/_generated/api";
import { normalizeText } from "../convex/model/kernel/text";
import { setup, withUser } from "./helpers";

type TestConvex = ReturnType<typeof setup>;

// Segunda, 21/12/2026, 10:00 em São Paulo.
const NOW = Date.UTC(2026, 11, 21, 13);
const DAY = 24 * 60 * 60 * 1000;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
});

const office = (t: TestConvex) =>
  withUser(t, { clerkId: "care", roles: [], permissionGrants: ["ordens.write"], name: "Escritório" });

const addCustomer = (t: TestConvex, name: string, address?: string) =>
  t.run((ctx) =>
    ctx.db.insert("customers", {
      name,
      nameNormalized: normalizeText(name),
      address,
      active: true,
      createdAt: NOW,
    })
  );

const visit = (taskId: string, over: object = {}) => ({
  taskId,
  type: "preventive" as const,
  date: NOW - 10 * DAY,
  customerName: "Farmácias Aurora",
  technicianName: "Bruno Lima",
  ...over,
});

const orders = (t: TestConvex) => t.run((ctx) => ctx.db.query("serviceOrders").collect());

describe("histórico do Auvo", () => {
  test("a visita vira OS concluída, ligada ao cliente e ao local, sem avisar ninguém", async () => {
    const t = setup();
    const asOffice = await office(t);
    const customerId = await addCustomer(t, "Farmácias Aurora", "Rua do Comércio, 15");
    const result = await asOffice.mutation(api.serviceOrderImport.run, {
      visits: [
        visit("101", { customerId, checkInAt: NOW - 10 * DAY, checkOutAt: NOW - 10 * DAY + 1 }),
        visit("102", { customerId }),
      ],
    });
    expect(result).toEqual({
      created: 2,
      updated: 0,
      withoutCustomer: 0,
      withoutSite: 0,
      pendingOpen: 0,
    });
    const [first, second] = await orders(t);
    expect(first).toMatchObject({
      status: "completed",
      outcome: "done",
      customerId,
      externalSource: "AUVO",
      externalId: "101",
      importedTechnician: "Bruno Lima",
    });
    expect(first.siteId).toBeDefined();
    expect(second.siteId).toBe(first.siteId);
    expect(second.number).toBe(first.number + 1);
    const detail = await asOffice.query(api.serviceOrders.get, { orderId: first._id });
    expect(detail).toMatchObject({ technicianName: "Bruno Lima", externalId: "101" });
    expect(await t.run((ctx) => ctx.db.query("notifications").collect())).toEqual([]);
  });

  test("importar de novo corrige sem duplicar e sem desfazer o que foi feito no app", async () => {
    const t = setup();
    const asOffice = await office(t);
    const customerId = await addCustomer(t, "Farmácias Aurora", "Rua do Comércio, 15");
    const pending = { customerId, pendingNote: "Trocar correia" };
    await asOffice.mutation(api.serviceOrderImport.run, { visits: [visit("101", pending)] });
    const [before] = await orders(t);
    expect(before.pendingOpen).toBe(true);
    await t.run((ctx) => ctx.db.patch("serviceOrders", before._id, { pendingOpen: false }));

    const result = await asOffice.mutation(api.serviceOrderImport.run, {
      visits: [visit("101", { pendingNote: "Trocar correia", report: "Texto corrigido" })],
    });
    expect(result).toMatchObject({ created: 0, updated: 1, withoutCustomer: 0 });
    const after = await orders(t);
    expect(after).toHaveLength(1);
    expect(after[0]).toMatchObject({
      report: "Texto corrigido",
      number: before.number,
      customerId,
      siteId: before.siteId,
      pendingOpen: false,
    });
  });

  test("só a pendência dos últimos 90 dias entra na fila", async () => {
    const t = setup();
    const asOffice = await office(t);
    const pendingNote = "Trocar correia";
    const result = await asOffice.mutation(api.serviceOrderImport.run, {
      visits: [visit("1", { pendingNote, date: NOW - 89 * DAY }), visit("2", { pendingNote, date: NOW - 91 * DAY })],
    });
    expect(result).toMatchObject({ pendingOpen: 1, withoutCustomer: 2 });
    expect((await orders(t)).map((order) => [order.outcome, order.pendingOpen])).toEqual([
      ["pending", true],
      ["pending", false],
    ]);
  });

  test("a conferência reconhece nomes únicos e tarefas que já vieram", async () => {
    const t = setup();
    const asOffice = await office(t);
    const customerId = await addCustomer(t, "Farmácias Aurora");
    await addCustomer(t, "Edifício Sol");
    await addCustomer(t, "Edifício Sol");
    await asOffice.mutation(api.serviceOrderImport.run, { visits: [visit("101", { customerId })] });
    const found = await asOffice.query(api.serviceOrderImport.check, {
      taskIds: ["101", "102"],
      customerNames: ["FARMACIAS AURORA", "Edifício Sol", "Ninguém"],
      technicianNames: ["escritorio", "Bruno Lima"],
    });
    expect(found.importedTaskIds).toEqual(["101"]);
    expect(found.customers.map(({ match }) => match?.name ?? null)).toEqual([
      "Farmácias Aurora",
      null,
      null,
    ]);
    expect(found.technicians.map(({ match }) => match?.name ?? null)).toEqual(["Escritório", null]);
  });

  test("recusa data no futuro, lote grande e quem não gerencia as OS", async () => {
    const t = setup();
    const asOffice = await office(t);
    await expect(
      asOffice.mutation(api.serviceOrderImport.run, { visits: [visit("1", { date: NOW + DAY })] })
    ).rejects.toThrow(/futuro/);
    await expect(
      asOffice.mutation(api.serviceOrderImport.run, {
        visits: Array.from({ length: 51 }, (_, index) => visit(String(index))),
      })
    ).rejects.toThrow(/Máximo de 50/);
    const asTech = await withUser(t, {
      clerkId: "tech",
      roles: ["qr_operator"],
      permissionGrants: ["ordens.campo"],
    });
    await expect(
      asTech.mutation(api.serviceOrderImport.run, { visits: [visit("1")] })
    ).rejects.toThrow();
    expect(await orders(t)).toEqual([]);
  });
});
