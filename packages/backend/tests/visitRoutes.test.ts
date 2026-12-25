import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { setup, withUser } from "./helpers";

type TestConvex = ReturnType<typeof setup>;

// Rota do dia e relatório ao cliente. Segunda, 11/01/2027, 8:00 em São Paulo.
const NOW = Date.UTC(2027, 0, 11, 11);
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const ADDRESS = "Rua Inventada, 100, São Paulo - SP";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const geocoder = (reply: () => Response) =>
  vi.spyOn(globalThis, "fetch").mockImplementation(async () => reply());
const pinAt = (lat: string, lon: string) => () =>
  new Response(JSON.stringify([{ lat, lon, place_rank: 30 }]), { status: 200 });

async function seed(t: TestConvex) {
  const asEng = await withUser(t, { clerkId: "eng", roles: ["engenharia"], name: "Eng" });
  const asTech = await withUser(t, {
    clerkId: "tech",
    roles: ["qr_operator" as const],
    permissionGrants: ["ordens.campo" as const],
    name: "Técnico",
  });
  const technicianId = (await asEng.query(api.serviceOrders.technicians, {})).find(
    (user) => user.name === "Técnico"
  )!._id;
  const customerId = await t.run((ctx) =>
    ctx.db.insert("customers", {
      name: "Clínica Inventada",
      nameNormalized: "clinica inventada",
      address: ADDRESS,
      phone: "(11) 90000-0000",
      active: true,
      createdAt: NOW,
    })
  );
  return { asEng, asTech, technicianId, customerId };
}
type Seed = Awaited<ReturnType<typeof seed>>;

const openOrder = ({ asEng, technicianId, customerId }: Seed, scheduledFor = NOW + 2 * HOUR) =>
  asEng.mutation(api.serviceOrders.create, {
    type: "corrective",
    customerId,
    technicianId,
    scheduledFor,
    description: "Anotação interna",
  });

const finish = (
  { asTech, customerId }: Seed,
  clientId: string,
  point: { lat: number; lng: number; accuracy?: number },
  orderId?: Id<"serviceOrders">
) =>
  asTech.mutation(api.serviceOrdersField.complete, {
    clientId,
    orderId,
    type: "corrective",
    customerId,
    checkIn: { at: Date.now(), ...point },
    checkOut: { at: Date.now() },
    answers: [],
    equipmentChecks: [],
    report: "Troca do capacitor",
    outcome: "done",
  });

const placeOf = (t: TestConvex) => t.run((ctx) => ctx.db.query("visitPlaces").take(10));
const settle = (t: TestConvex) => t.finishAllScheduledFunctions(vi.runAllTimers);

describe("rota do dia", () => {
  test("a OS aberta busca o endereço uma vez, e o dia já vem com a posição", async () => {
    const t = setup();
    const s = await seed(t);
    const search = geocoder(pinAt("-23.55", "-46.63"));
    await openOrder(s);
    await openOrder(s, NOW + 4 * HOUR);
    await settle(t);
    expect(search).toHaveBeenCalledTimes(1);
    const stops = await s.asEng.query(api.visitRoutes.day, { from: NOW, to: NOW + DAY });
    expect(stops.map((stop) => [stop.position, stop.fixedTime])).toEqual([
      [{ lat: -23.55, lng: -46.63 }, true],
      [{ lat: -23.55, lng: -46.63 }, true],
    ]);
    const agenda = await s.asTech.query(api.serviceOrdersField.agenda, {});
    expect("open" in agenda && agenda.open[0]).toMatchObject({
      position: { lat: -23.55, lng: -46.63 },
      fixedTime: true,
    });
  });

  test("o check-in corrige a posição; sem precisão ou longe do endereço, não", async () => {
    const t = setup();
    const s = await seed(t);
    geocoder(pinAt("-23.55", "-46.63"));
    await openOrder(s);
    await settle(t);
    await finish(s, "visita-imprecisa", { lat: -23.551, lng: -46.631, accuracy: 900 });
    await finish(s, "visita-de-casa", { lat: -23.7, lng: -46.9, accuracy: 10 });
    expect(await placeOf(t)).toMatchObject([{ source: "address", lat: -23.55 }]);
    await finish(s, "visita-no-cliente", { lat: -23.551, lng: -46.631, accuracy: 10 });
    expect(await placeOf(t)).toMatchObject([{ source: "visit", lat: -23.551, lng: -46.631 }]);
  });

  test("falha do serviço volta à fila no dia seguinte; não achado, só depois de uma semana", async () => {
    const t = setup();
    const s = await seed(t);
    const search = geocoder(() => new Response("busy", { status: 503 }));
    await openOrder(s, NOW + 9 * DAY);
    await settle(t);
    expect(await placeOf(t)).toMatchObject([{ status: "failed" }]);
    vi.setSystemTime(NOW + 3 * DAY);
    search.mockImplementation(async () => new Response("[]", { status: 200 }));
    await t.mutation(internal.visitRoutes.requestMissing, {});
    await settle(t);
    expect(await placeOf(t)).toMatchObject([{ status: "not_found" }]);
    search.mockClear();
    vi.setSystemTime(NOW + 5 * DAY);
    await t.mutation(internal.visitRoutes.requestMissing, {});
    await settle(t);
    expect(search).not.toHaveBeenCalled();
  });

  test("a visita que se agendou sozinha não tem hora marcada até ser remarcada", async () => {
    const t = setup();
    const s = await seed(t);
    geocoder(pinAt("-23.55", "-46.63"));
    await s.asEng.mutation(api.maintenanceRoutines.create, {
      customerIds: [s.customerId],
      visitDay: 12,
      frequency: "monthly",
      startCompetence: "2027-01",
      technicianId: s.technicianId,
    });
    const tomorrow = { from: NOW + DAY - 11 * HOUR, to: NOW + 2 * DAY - 11 * HOUR };
    const [visit] = await s.asEng.query(api.visitRoutes.day, tomorrow);
    expect(visit).toMatchObject({ fixedTime: false, date: NOW + DAY + HOUR });
    await s.asEng.mutation(api.serviceOrders.updateScheduled, {
      orderId: visit._id,
      address: ADDRESS,
      technicianId: s.technicianId,
      scheduledFor: NOW + DAY + 5 * HOUR,
    });
    const [moved] = await s.asEng.query(api.visitRoutes.day, tomorrow);
    expect(moved.fixedTime).toBe(true);
    await settle(t);
  });
});

describe("relatório ao cliente", () => {
  test("o link abre sem login, sem o que é interno, e para de abrir quando desativado", async () => {
    const t = setup();
    const s = await seed(t);
    geocoder(pinAt("-23.55", "-46.63"));
    const orderId = await openOrder(s);
    await settle(t);
    await expect(s.asEng.mutation(api.visitReports.createLink, { orderId })).rejects.toThrow(/concluída/);
    await finish(s, "visita-concluida", { lat: -23.55, lng: -46.63 }, orderId);
    const token = await s.asEng.mutation(api.visitReports.createLink, { orderId });
    expect(await s.asEng.mutation(api.visitReports.createLink, { orderId })).toBe(token);

    const report = await t.query(api.visitReports.open, { token });
    expect(report).toMatchObject({ customerName: "Clínica Inventada", report: "Troca do capacitor" });
    const text = JSON.stringify(report);
    for (const internalFact of ["Anotação interna", "-46.63", s.customerId, s.technicianId]) {
      expect(text).not.toContain(internalFact);
    }

    expect(await t.query(api.visitReports.open, { token: "0".repeat(64) })).toBeNull();
    expect(await t.query(api.visitReports.open, { token: "" })).toBeNull();
    await s.asEng.mutation(api.visitReports.revokeLink, { orderId });
    expect(await t.query(api.visitReports.open, { token })).toBeNull();
    expect(await s.asEng.mutation(api.visitReports.createLink, { orderId })).not.toBe(token);
  });

  test("mostra para quem mandar e guarda quem mandou", async () => {
    const t = setup();
    const s = await seed(t);
    geocoder(pinAt("-23.55", "-46.63"));
    await t.run(async (ctx) => {
      const contact = { customerId: s.customerId, createdAt: NOW };
      await ctx.db.insert("customerContacts", { ...contact, name: "Zeladoria", email: "z@example.com" });
      await ctx.db.insert("customerContacts", { ...contact, name: "Antigo", phone: "1", active: false });
      await ctx.db.insert("customerContacts", { ...contact, name: "Sem contato" });
    });
    const orderId = await finish(s, "visita-concluida", { lat: -23.55, lng: -46.63 });
    const before = await s.asEng.query(api.visitReports.delivery, { orderId });
    expect(before.recipients.map((person) => person.name)).toEqual(["Zeladoria", "Clínica Inventada"]);
    expect(before.sent).toBeNull();
    await s.asEng.mutation(api.visitReports.markSent, { orderId, channel: "email", to: "Zeladoria" });
    const { sent } = await s.asEng.query(api.visitReports.delivery, { orderId });
    expect(sent).toEqual({ at: NOW, byName: "Eng", channel: "email", to: "Zeladoria" });
    await expect(s.asTech.mutation(api.visitReports.createLink, { orderId })).rejects.toThrow();
    await settle(t);
  });
});
