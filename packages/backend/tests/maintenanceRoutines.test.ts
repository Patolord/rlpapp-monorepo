import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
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

async function seed(t: TestConvex) {
  const asEng = await withUser(t, { clerkId: "eng", roles: ["engenharia"], name: "Eng" });
  const field = { roles: ["qr_operator" as const], permissionGrants: ["ordens.campo" as const] };
  const asTech = await withUser(t, { clerkId: "tech", ...field, name: "Técnico" });
  const asOther = await withUser(t, { clerkId: "other", ...field, name: "Outro" });
  const technicians = await asEng.query(api.serviceOrders.technicians, {});
  const idOf = (name: string) => technicians.find((user) => user.name === name)!._id;
  return { asEng, asTech, asOther, tech: idOf("Técnico"), other: idOf("Outro") };
}

const addCustomer = (t: TestConvex, name: string, address = "Rua A, 10") =>
  t.run((ctx) =>
    ctx.db.insert("customers", {
      name,
      nameNormalized: name.toLowerCase(),
      address,
      active: true,
      createdAt: NOW,
    })
  );

const ordersOf = (t: TestConvex, customerId: Id<"customers">) =>
  t.run((ctx) =>
    ctx.db
      .query("serviceOrders")
      .withIndex("by_customerId_and_date", (q) => q.eq("customerId", customerId))
      .take(50)
  );

const summaryOf = async (t: TestConvex, customerId: Id<"customers">) =>
  (await ordersOf(t, customerId)).map((o) => [
    o.competence ?? null,
    new Date(o.date).toISOString().slice(0, 10),
    o.status,
  ]);

const noticesOf = (t: TestConvex) =>
  t.run(async (ctx) =>
    (await ctx.db.query("notifications").take(50)).map((n) => [n.kind, n.title, n.body])
  );

const ensure = (t: TestConvex) => t.mutation(internal.maintenancePlans.ensureVisits, {});

const monthly = { frequency: "monthly" as const, startCompetence: "2026-12" };

function visit(clientId: string, at: number, customerId: Id<"customers">) {
  return {
    clientId,
    type: "preventive" as const,
    customerId,
    checkIn: { at },
    checkOut: { at },
    answers: [],
    equipmentChecks: [],
    report: "Limpeza dos filtros",
    outcome: "done" as const,
  };
}

describe("rotinas de preventiva: agenda", () => {
  test("agenda este mês e o próximo em dia útil, sem duplicar, e abre o mês que entra", async () => {
    const t = setup();
    const { asEng, tech } = await seed(t);
    const customerId = await addCustomer(t, "Aurora");
    // 25/12 é Natal e 26 e 27 são fim de semana; 25/01/2027 é segunda.
    await asEng.mutation(api.maintenanceRoutines.create, {
      customerIds: [customerId],
      ...monthly,
      visitDay: 25,
      technicianId: tech,
    });
    await ensure(t);
    const first = [
      ["2026-12", "2026-12-28", "scheduled"],
      ["2027-01", "2027-01-25", "scheduled"],
    ];
    expect(await summaryOf(t, customerId)).toEqual(first);
    vi.setSystemTime(Date.UTC(2027, 0, 1, 8));
    await ensure(t);
    await ensure(t);
    expect(await summaryOf(t, customerId)).toEqual([
      ...first,
      ["2027-02", "2027-02-25", "scheduled"],
    ]);
  });

  test("com o dia já passado começa no mês seguinte; trimestral pula os meses do meio", async () => {
    const t = setup();
    const { asEng } = await seed(t);
    const customerId = await addCustomer(t, "Aurora");
    await asEng.mutation(api.maintenanceRoutines.create, {
      customerIds: [customerId],
      frequency: "quarterly",
      startCompetence: "2026-12",
      visitDay: 10,
    });
    expect(await summaryOf(t, customerId)).toEqual([]);
    const [row] = (await asEng.query(api.maintenanceRoutines.list, {})) as { nextVisit: string }[];
    expect(row.nextVisit).toBe("2027-03-10");
    vi.setSystemTime(Date.UTC(2027, 1, 1, 8));
    await ensure(t);
    expect(await summaryOf(t, customerId)).toEqual([["2027-03", "2027-03-10", "scheduled"]]);
  });

  test("cliente arquivado não recebe visita nova", async () => {
    const t = setup();
    const { asEng } = await seed(t);
    const customerId = await addCustomer(t, "Aurora");
    await asEng.mutation(api.maintenanceRoutines.create, {
      customerIds: [customerId],
      ...monthly,
      visitDay: 28,
    });
    await t.run((ctx) => ctx.db.patch("customers", customerId, { active: false }));
    vi.setSystemTime(Date.UTC(2027, 0, 1, 8));
    await ensure(t);
    expect(await ordersOf(t, customerId)).toHaveLength(2);
  });

  test("em lote, espalha pelos dias úteis, com vizinhos juntos, e avisa o técnico uma vez", async () => {
    const t = setup();
    const { asEng, tech } = await seed(t);
    const customerIds: Id<"customers">[] = [];
    // 40 clientes em dois bairros, cadastrados alternados.
    for (let i = 0; i < 40; i += 1) {
      const cep = i % 2 === 0 ? "04500-000" : "01300-000";
      customerIds.push(await addCustomer(t, `Cliente ${i}`, `Rua ${i}, São Paulo, ${cep}`));
    }
    const created = await asEng.mutation(api.maintenanceRoutines.create, {
      customerIds,
      frequency: "monthly",
      startCompetence: "2027-01",
      technicianId: tech,
    });
    expect(created).toBe(40);
    const orders = await t.run((ctx) => ctx.db.query("serviceOrders").take(100));
    const byDay = Map.groupBy(orders, (o) => new Date(o.date).toISOString().slice(0, 10));
    // Janeiro de 2027 tem 19 dias úteis até o dia 28: três por dia, no máximo.
    expect(Math.max(...[...byDay.values()].map((list) => list.length))).toBe(3);
    const lastOf = (cep: string) =>
      Math.max(...orders.filter((o) => o.address!.includes(cep)).map((o) => o.date));
    const firstOf = (cep: string) =>
      Math.min(...orders.filter((o) => o.address!.includes(cep)).map((o) => o.date));
    expect(lastOf("01300")).toBeLessThanOrEqual(firstOf("04500"));
    const notices = await noticesOf(t);
    expect(notices).toHaveLength(1);
    expect(notices[0][1]).toBe("40 visitas novas na sua agenda");

    // Os próximos entram nos dias mais livres.
    const extra = await addCustomer(t, "Extra");
    await asEng.mutation(api.maintenanceRoutines.create, {
      customerIds: [extra],
      frequency: "monthly",
      startCompetence: "2027-01",
      technicianId: tech,
    });
    const day = new Date((await ordersOf(t, extra))[0].date).toISOString().slice(0, 10);
    expect(byDay.get(day)?.length ?? 0).toBeLessThan(3);
  });

  test("mudar leva junto só o que não foi remarcado; encerrar cancela", async () => {
    const t = setup();
    const { asEng, tech, other } = await seed(t);
    const customerId = await addCustomer(t, "Aurora");
    await asEng.mutation(api.maintenanceRoutines.create, {
      customerIds: [customerId],
      ...monthly,
      visitDay: 28,
      technicianId: tech,
    });
    const [december] = await ordersOf(t, customerId);
    const moved = Date.UTC(2026, 11, 30, 12);
    await asEng.mutation(api.serviceOrders.updateScheduled, {
      orderId: december._id,
      technicianId: tech,
      scheduledFor: moved,
    });
    const routineId = december.routineId!;
    await asEng.mutation(api.maintenanceRoutines.update, {
      routineId,
      ...monthly,
      visitDay: 12,
      technicianId: other,
    });
    const after = await ordersOf(t, customerId);
    expect(after.map((o) => [o.date, o.technicianId])).toEqual([
      [moved, other],
      [Date.UTC(2027, 0, 12, 12), other],
    ]);
    await asEng.mutation(api.maintenanceRoutines.close, { routineId });
    expect((await ordersOf(t, customerId)).map((o) => o.status)).toEqual(["canceled", "canceled"]);
    expect(await asEng.query(api.maintenanceRoutines.list, {})).toEqual([]);
  });
});

describe("rotinas de preventiva: em campo", () => {
  async function withRoutine(t: TestConvex, technicianId?: Id<"users">) {
    const users = await seed(t);
    const customerId = await addCustomer(t, "Aurora");
    await users.asEng.mutation(api.maintenanceRoutines.create, {
      customerIds: [customerId],
      ...monthly,
      visitDay: 22,
      technicianId: technicianId ?? users.tech,
    });
    return { ...users, customerId };
  }

  test("preventiva aberta no local é a que estava agendada, mesmo feita por um colega", async () => {
    const t = setup();
    const { asOther, asEng, other, customerId } = await withRoutine(t);
    await asOther.mutation(api.serviceOrdersField.complete, visit("visita-0001", NOW, customerId));
    const orders = await ordersOf(t, customerId);
    expect(orders).toHaveLength(2);
    expect(orders[0]).toMatchObject({
      competence: "2026-12",
      status: "completed",
      technicianId: other,
    });
    const [row] = (await asEng.query(api.maintenanceRoutines.list, {})) as {
      lastVisitAt: number;
      nextVisit: string;
    }[];
    expect(row).toMatchObject({ lastVisitAt: NOW, nextVisit: "2027-01-22" });
  });

  test("corretiva e cliente com duas rotinas abrem OS própria", async () => {
    const t = setup();
    const { asEng, asTech, tech, customerId } = await withRoutine(t);
    await asTech.mutation(api.serviceOrdersField.complete, {
      ...visit("visita-0002", NOW, customerId),
      type: "corrective",
    });
    await asEng.mutation(api.maintenanceRoutines.create, {
      customerIds: [customerId],
      ...monthly,
      name: "Cobertura",
      visitDay: 22,
      technicianId: tech,
    });
    await asTech.mutation(api.serviceOrdersField.complete, visit("visita-0003", NOW, customerId));
    const done = (await ordersOf(t, customerId)).filter((o) => o.status === "completed");
    expect(done.map((o) => o.routineId)).toEqual([undefined, undefined]);
  });

  test("a visita que ninguém fez sai da agenda no dia da seguinte, e só ela", async () => {
    const t = setup();
    const { customerId } = await withRoutine(t);
    vi.setSystemTime(Date.UTC(2027, 0, 21, 8));
    await ensure(t);
    expect((await ordersOf(t, customerId))[0].status).toBe("scheduled");
    vi.setSystemTime(Date.UTC(2027, 0, 22, 8));
    await ensure(t);
    expect(await summaryOf(t, customerId)).toEqual([
      ["2026-12", "2026-12-22", "canceled"],
      ["2027-01", "2027-01-22", "scheduled"],
      ["2027-02", "2027-02-22", "scheduled"],
    ]);
  });
});

describe("manutenção: conferência semanal", () => {
  test("lista atrasadas, sem técnico e contratos a renovar, e avisa quem gerencia", async () => {
    const t = setup();
    const { asEng, asTech, tech } = await seed(t);
    const [late, free, ending] = [
      await addCustomer(t, "Atrasado"),
      await addCustomer(t, "Sem técnico"),
      await addCustomer(t, "A renovar"),
    ];
    const create = (customerId: Id<"customers">, extra: object) =>
      asEng.mutation(api.maintenanceRoutines.create, {
        customerIds: [customerId],
        ...monthly,
        visitDay: 28,
        technicianId: tech,
        ...extra,
      });
    expect(await t.mutation(internal.maintenanceRoutines.weeklyCheck, {})).toBe(0);
    await create(late, { visitDay: 22 });
    await create(free, { technicianId: undefined });
    await create(ending, { endCompetence: "2027-01" });
    vi.setSystemTime(NOW + 2 * DAY);

    const found = (await asEng.query(api.maintenanceRoutines.attention, {})) as {
      late: { customerName: string }[];
      unassigned: { customerName: string }[];
      renewals: { customerName: string; expired: boolean }[];
    };
    expect(found.late.map((o) => o.customerName)).toEqual(["Atrasado"]);
    expect(found.unassigned.map((o) => o.customerName)).toEqual(["Sem técnico"]);
    expect(found.renewals).toMatchObject([{ customerName: "A renovar", expired: false }]);

    expect(await t.mutation(internal.maintenanceRoutines.weeklyCheck, {})).toBe(1);
    expect((await noticesOf(t)).at(-1)).toEqual([
      "N27",
      "Conferência da manutenção",
      "1 visita atrasada, 1 visita sem técnico, 1 contrato a renovar.",
    ]);
    await expect(asTech.query(api.maintenanceRoutines.list, {})).rejects.toThrow();
  });
});
