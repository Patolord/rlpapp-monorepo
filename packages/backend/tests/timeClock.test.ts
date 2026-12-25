import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { toBrtDateKey } from "@upcraft/ponto/brt";
import { setup, withUser, runInPonto, setPontoCpf } from "./helpers";

/** Relógio fixo em Brasília (a leitura do dia depende do horário). */
const DAY = "2026-03-10";
function setClock(label: string) {
  vi.setSystemTime(Date.parse(`${DAY}T${label}:00-03:00`));
}
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  setClock("07:00");
});
afterEach(() => {
  vi.useRealTimers();
});

const OBRA_A = { latitude: -23.5290093, longitude: -46.6738077, radiusMeters: 300 };
const OBRA_B = { latitude: -23.6, longitude: -46.7, radiusMeters: 300 };

async function userIdOf(t: ReturnType<typeof setup>, clerkId: string): Promise<Id<"users">> {
  return await t.run(async (ctx) => {
    const user = await ctx.db
      .query("users")
      .withIndex("by_clerkId", (q) => q.eq("clerkId", clerkId))
      .unique();
    return user!._id;
  });
}

async function seed() {
  const t = setup();
  const hr = await withUser(t, { clerkId: "hr", name: "RH", roles: ["rh"] });
  const ana = await withUser(t, {
    clerkId: "ana",
    name: "Ana",
    roles: ["qr_operator"],
    permissionGrants: ["ponto.registrar"],
  });
  const bruno = await withUser(t, {
    clerkId: "bruno",
    name: "Bruno",
    roles: ["qr_operator"],
    permissionGrants: ["ponto.registrar"],
  });
  // Carla bate ponto mas não marcou hoje; Diego não bate ponto.
  await withUser(t, {
    clerkId: "carla",
    name: "Carla",
    roles: [],
    permissionGrants: ["ponto.registrar"],
  });
  await withUser(t, { clerkId: "diego", name: "Diego", roles: ["engenharia"] });
  await withUser(t, { clerkId: "admin", name: "Admin", roles: ["admin"] });

  const { projectA, projectB } = await t.run(async (ctx) => ({
    projectA: await ctx.db.insert("projects", {
      name: "Obra A",
      floors: [],
      createdAt: Date.now(),
      geofence: OBRA_A,
    }),
    projectB: await ctx.db.insert("projects", {
      name: "Obra B",
      floors: [],
      createdAt: Date.now(),
      geofence: OBRA_B,
    }),
  }));
  await hr.mutation(api.timeClock.updateTimeClockSettings, { duplicateWindowMinutes: 0 });
  return { t, hr, ana, bruno, projectA, projectB };
}

describe("timeClock: presença", () => {
  test("getDay e getLiveStatus listam quem bate ponto, presentes, ausentes e obras", async () => {
    const { t, hr, ana, bruno, projectA, projectB } = await seed();
    const entry = await ana.mutation(api.timeClockPunch.register, {
      clientPunchId: "ana-1",
      capturedAt: Date.now(),
      latitude: OBRA_A.latitude,
      longitude: OBRA_A.longitude,
    });
    await bruno.mutation(api.timeClockPunch.register, {
      clientPunchId: "bruno-1",
      capturedAt: Date.now(),
      latitude: OBRA_B.latitude,
      longitude: OBRA_B.longitude,
    });
    setClock("12:00");
    await bruno.mutation(api.timeClockPunch.register, {
      clientPunchId: "bruno-2",
      capturedAt: Date.now(),
      latitude: OBRA_B.latitude,
      longitude: OBRA_B.longitude,
    });
    const date = entry.date;
    const anaId = await userIdOf(t, "ana");

    const day = await hr.query(api.timeClock.getDay, { date });
    expect(day.people.map((person) => person.name)).toEqual(["Ana", "Bruno", "Carla"]);
    expect(day.summary).toMatchObject({ total: 3, present: 2, absent: 1, punches: 3 });
    expect(day.people.find((person) => person.name === "Ana")).toMatchObject({
      userId: anaId,
      present: true,
      projectId: projectA,
      projectName: "Obra A",
      punchCount: 1,
    });
    expect(day.people.find((person) => person.name === "Carla")?.present).toBe(false);
    expect(day.worksites.find((w) => w.projectId === projectB)).toMatchObject({
      peopleCount: 1,
      punchCount: 2,
    });

    const live = await hr.query(api.timeClock.getLiveStatus, { date });
    expect(live.summary).toMatchObject({ total: 3, onSite: 1, lunch: 1, absent: 1 });
    expect(live.people.find((person) => person.name === "Bruno")).toMatchObject({
      status: "lunch",
      projectName: "Obra B",
      locationExact: true,
    });
    const board = live.worksites.find((w) => w.projectId === projectA);
    expect(board?.people.map((person) => person.name)).toEqual(["Ana"]);
  });

  test("a engenharia vê só quem está em serviço e em qual obra, sem o resto do ponto", async () => {
    const { t, ana, bruno, projectA } = await seed();
    const engineer = await withUser(t, { clerkId: "eng", name: "Eng", roles: ["engenheiro"] });
    const punch = (who: typeof ana, clientPunchId: string) =>
      who.mutation(api.timeClockPunch.register, {
        clientPunchId,
        capturedAt: Date.now(),
        latitude: OBRA_A.latitude,
        longitude: OBRA_A.longitude,
      });
    const { date } = await punch(ana, "ana-1");
    // Bruno cumpre o dia inteiro e já saiu; Carla não bateu ponto.
    for (const label of ["07:00", "12:00", "13:00", "17:00"]) {
      setClock(label);
      await punch(bruno, `bruno-${label}`);
    }

    expect(await engineer.query(api.timeClock.listInService, { date })).toEqual([
      { userId: await userIdOf(t, "ana"), name: "Ana", projectId: projectA, projectName: "Obra A" },
    ]);
    await expect(engineer.query(api.timeClock.getLiveStatus, { date })).rejects.toThrow();

    const buyer = await withUser(t, { clerkId: "buyer", name: "Compras", roles: ["compras"] });
    await expect(buyer.query(api.timeClock.listInService, { date })).rejects.toThrow();
  });

  test("quem perdeu a permissão continua aparecendo nos dias em que marcou", async () => {
    const { t, hr, ana } = await seed();
    const entry = await ana.mutation(api.timeClockPunch.register, {
      clientPunchId: "ana-1",
      capturedAt: Date.now(),
      latitude: OBRA_A.latitude,
      longitude: OBRA_A.longitude,
    });
    const anaId = await userIdOf(t, "ana");
    await hr.mutation(api.timeClock.setClocksIn, { userId: anaId, enabled: false });
    const day = await hr.query(api.timeClock.getDay, { date: entry.date });
    expect(day.people.find((person) => person.userId === anaId)?.present).toBe(true);
  });

  test("getMonthStats agrega homem-dia por pessoa e obra a partir dos resumos", async () => {
    const { t, hr, projectA } = await seed();
    const anaId = await userIdOf(t, "ana");
    const brunoId = await userIdOf(t, "bruno");
    await runInPonto(t, async (ctx) => {
      const base = {
        firstPunchAt: 0,
        lastPunchAt: 0,
        lastKind: "saida" as const,
        punchCount: 4,
        updatedAt: 0,
      };
      await ctx.db.insert("clockDays", {
        ...base,
        date: "2026-01-14",
        userId: anaId,
        personName: "Ana",
        projectId: projectA,
        projectName: "Obra A",
      });
      await ctx.db.insert("clockDays", {
        ...base,
        date: "2026-01-15",
        userId: anaId,
        personName: "Ana",
        projectId: projectA,
        projectName: "Obra A",
      });
      await ctx.db.insert("clockDays", {
        ...base,
        date: "2026-01-15",
        userId: brunoId,
        personName: "Bruno",
      });
      await ctx.db.insert("clockDays", {
        ...base,
        date: "2026-02-01",
        userId: brunoId,
        personName: "Bruno",
      });
    });
    const stats = await hr.query(api.timeClock.getMonthStats, { year: 2026, month: 1 });
    expect(stats).toMatchObject({
      from: "2026-01-01",
      to: "2026-01-31",
      totalManDays: 3,
      uniquePeople: 2,
      uniqueWorksites: 1,
    });
    expect(stats.byWorksite.find((row) => row.projectId === projectA)).toMatchObject({
      projectName: "Obra A",
      totalManDays: 2,
      uniquePeople: 1,
    });
    expect(stats.byPerson.find((row) => row.userId === brunoId)?.worksites).toEqual([
      { projectId: null, projectName: null, days: 1 },
    ]);
  });
});

describe("timeClock: foto da marcação", () => {
  test("a rota HTTP confere rh.ponto.read a cada pedido e não expõe URL do storage", async () => {
    const { t, hr, ana } = await seed();
    const photoId = await t.run((ctx) =>
      ctx.storage.store(new Blob([new Uint8Array([1, 2, 3])], { type: "image/jpeg" }))
    );
    const receipt = await ana.mutation(api.timeClockPunch.register, {
      clientPunchId: "ana-photo",
      capturedAt: Date.now(),
      latitude: OBRA_A.latitude,
      longitude: OBRA_A.longitude,
      photoStorageId: photoId as Id<"_storage">,
      photoCapturedAt: Date.now(),
    });
    const path = `/time-clock/photo/${receipt.punchId}`;

    const ok = await hr.fetch(path, { method: "GET" });
    expect(ok.status).toBe(200);
    expect(ok.headers.get("Content-Type")).toBe("image/jpeg");
    expect(ok.headers.get("Cache-Control")).toContain("no-store");
    expect(new Uint8Array(await ok.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));

    expect((await ana.fetch(path, { method: "GET" })).status).toBe(403);
    expect((await t.fetch(path, { method: "GET" })).status).toBe(401);
    expect((await hr.fetch("/time-clock/photo/nope", { method: "GET" })).status).toBe(404);
  });
});

describe("timeClock: configurações", () => {
  test("RH define e remove a cerca de uma obra", async () => {
    const { hr, projectA } = await seed();
    await hr.mutation(api.timeClock.setProjectGeofence, {
      projectId: projectA,
      geofence: { latitude: -23.5, longitude: -46.6, radiusMeters: 150.4 },
    });
    let worksites = await hr.query(api.timeClock.listWorksites, {});
    expect(worksites.find((w) => w.projectId === projectA)?.geofence).toEqual({
      latitude: -23.5,
      longitude: -46.6,
      radiusMeters: 150,
    });
    await expect(
      hr.mutation(api.timeClock.setProjectGeofence, {
        projectId: projectA,
        geofence: { latitude: -23.5, longitude: -46.6, radiusMeters: 5 },
      })
    ).rejects.toThrow(/Raio inválido/);
    await hr.mutation(api.timeClock.setProjectGeofence, { projectId: projectA, geofence: null });
    worksites = await hr.query(api.timeClock.listWorksites, {});
    expect(worksites.find((w) => w.projectId === projectA)?.geofence).toBeNull();
  });

  test("a obra sem cerca recebe a sugestão pela posição no mapa, até alguém salvar", async () => {
    const { t, hr, projectA } = await seed();
    const [exact, street, completed, twin] = await t.run(async (ctx) => {
      const base = { floors: [], createdAt: 1 };
      const at = { latitude: -23.9, longitude: -46.7, source: "geocoded" as const, updatedAt: 1 };
      return [
        await ctx.db.insert("projects", { ...base, name: "No número", location: at }),
        await ctx.db.insert("projects", {
          ...base,
          name: "Só a rua",
          location: { ...at, latitude: -23.7, approximate: true },
        }),
        await ctx.db.insert("projects", {
          ...base,
          name: "Entregue",
          status: "completed",
          location: { ...at, latitude: -23.8 },
        }),
        await ctx.db.insert("projects", { ...base, name: "Mesmo prédio", location: at }),
      ];
    });
    const worksite = async (id: Id<"projects">) =>
      (await hr.query(api.timeClock.listWorksites, {})).find((w) => w.projectId === id)!;

    expect(await worksite(exact)).toMatchObject({
      geofence: null,
      suggestion: { latitude: -23.9, longitude: -46.7, radiusMeters: 150, approximate: false },
      overlaps: [],
    });
    expect((await worksite(street)).suggestion?.approximate).toBe(true);
    expect((await worksite(completed)).suggestion).toBeNull();
    // Sugestão não controla nada: só a cerca salva conta.
    expect((await t.run((ctx) => ctx.db.get("projects", exact)))?.geofence).toBeUndefined();

    await hr.mutation(api.timeClock.setProjectGeofence, {
      projectId: exact,
      geofence: { latitude: -23.9, longitude: -46.7, radiusMeters: 150 },
    });
    expect((await worksite(exact)).suggestion).toBeNull();
    expect((await worksite(twin)).overlaps).toEqual(["No número"]);
    expect((await worksite(projectA)).overlaps).toEqual([]);
  });

  test("RH libera e retira o ponto de um usuário sem mexer nos outros acessos", async () => {
    const { t, hr } = await seed();
    const diegoId = await userIdOf(t, "diego");
    const adminId = await userIdOf(t, "admin");
    let people = await hr.query(api.timeClock.listClockPeople, {});
    expect(people.find((p) => p.userId === diegoId)?.clocksIn).toBe(false);
    // Administração não bate ponto só por ter acesso total.
    expect(people.find((p) => p.userId === adminId)?.clocksIn).toBe(false);

    // Sem CPF o ponto não é liberado: o CPF vai em cada marcação.
    await expect(
      hr.mutation(api.timeClock.setClocksIn, { userId: diegoId, enabled: true })
    ).rejects.toThrow("Ligue antes Diego a uma ficha de funcionário");
    await setPontoCpf(t, hr, diegoId, null);
    await expect(
      hr.mutation(api.timeClock.setClocksIn, { userId: diegoId, enabled: true })
    ).rejects.toThrow("Informe o CPF na ficha de Diego");
    await setPontoCpf(t, hr, diegoId, "52998224725");
    await hr.mutation(api.timeClock.setClocksIn, { userId: diegoId, enabled: true });
    people = await hr.query(api.timeClock.listClockPeople, {});
    expect(people.find((p) => p.userId === diegoId)?.clocksIn).toBe(true);
    const diego = await t.run((ctx) => ctx.db.get("users", diegoId));
    expect(diego?.roles).toEqual(["engenharia"]);
    expect(diego?.permissionGrants).toEqual(["ponto.registrar"]);

    await hr.mutation(api.timeClock.setClocksIn, { userId: diegoId, enabled: false });
    const after = await t.run((ctx) => ctx.db.get("users", diegoId));
    expect(after?.permissionGrants).toEqual([]);
    expect(after?.permissionDenials).toEqual([]);
  });

  test("quem não é do RH não lê nem configura o ponto", async () => {
    const { t, ana, projectA } = await seed();
    const engineer = t.withIdentity({ subject: "diego" });
    const date = toBrtDateKey(Date.now());
    for (const client of [ana, engineer]) {
      await expect(client.query(api.timeClock.getDay, { date })).rejects.toThrow();
      await expect(client.query(api.timeClock.getLiveStatus, { date })).rejects.toThrow();
      await expect(client.query(api.timeClock.listClockPeople, {})).rejects.toThrow();
      await expect(
        client.mutation(api.timeClock.setProjectGeofence, { projectId: projectA, geofence: null })
      ).rejects.toThrow();
      await expect(
        client.mutation(api.timeClock.setClocksIn, {
          userId: await userIdOf(t, "ana"),
          enabled: false,
        })
      ).rejects.toThrow();
    }
  });
});
