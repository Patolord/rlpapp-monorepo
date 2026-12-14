import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "../convex/_generated/api";
import {
  GEOCODER_SPACING_MS,
  addressSearchQueries,
} from "../convex/model/engineering/addressGeocoder";
import { setup, withUser } from "./helpers";

// Obras no mapa: a posição vem do pin marcado à mão, do centro da cerca do
// ponto ou do endereço achado pelo geocodificador (aqui, um fetch falso).

const T0 = Date.UTC(2026, 10, 2, 15);
const ADDRESS = "Av. Paulista, 1000 - Bela Vista, São Paulo - SP, 01310-100";

type Reply = { lat: string; lon: string }[] | "error";

describe("obras no mapa", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  /** O geocodificador responde conforme o texto buscado; guarda as buscas. */
  function fakeGeocoder(reply: (query: string) => Reply) {
    const queries: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = new URL(String(input));
      expect(url.origin).toBe("https://nominatim.openstreetmap.org");
      expect(new Headers(init?.headers).get("User-Agent")).toMatch(/^rlpapp/);
      const query = url.searchParams.get("q") ?? "";
      queries.push(query);
      const answer = reply(query);
      return answer === "error"
        ? new Response("busy", { status: 503 })
        : new Response(JSON.stringify(answer), { status: 200 });
    });
    return queries;
  }

  async function seed() {
    const t = setup();
    const customerId = await t.run(async (ctx) =>
      ctx.db.insert("customers", {
        name: "Construtora Alfa",
        nameNormalized: "construtora alfa",
        active: true,
        createdAt: T0,
      })
    );
    const admin = await withUser(t, { clerkId: "admin_map", roles: ["admin"] });
    const settle = () => t.finishAllScheduledFunctions(() => vi.runAllTimers());
    const createProject = (name: string, legacyNumber: number, address?: string) =>
      admin.mutation(api.projects.create, { name, legacyNumber, customerId, address });
    const pinOf = async (projectId: string) =>
      (await admin.query(api.projects.listMapPins, {})).find((pin) => pin.projectId === projectId)!;
    return { t, admin, customerId, settle, createProject, pinOf };
  }

  test("a obra criada com endereço entra no mapa pela busca do endereço", async () => {
    const queries = fakeGeocoder(() => [{ lat: "-23.5649", lon: "-46.6520" }]);
    const { settle, createProject, pinOf } = await seed();
    const projectId = await createProject("Obra 1823", 1823, ADDRESS);

    expect(await pinOf(projectId)).toMatchObject({
      latitude: null,
      positionSource: null,
      lookupStatus: "pending",
      customerName: "Construtora Alfa",
      legacyNumber: 1823,
    });
    await settle();
    expect(queries).toEqual([ADDRESS]);
    expect(await pinOf(projectId)).toMatchObject({
      latitude: -23.5649,
      longitude: -46.652,
      positionSource: "geocoded",
      lookupStatus: null,
    });
  });

  test("endereço não encontrado tenta sem o CEP e fica marcado como não encontrado", async () => {
    const queries = fakeGeocoder(() => []);
    const { settle, createProject, pinOf } = await seed();
    const projectId = await createProject("Obra 1796", 1796, ADDRESS);
    await settle();
    expect(queries).toEqual([ADDRESS, "Av. Paulista, 1000 - Bela Vista, São Paulo - SP"]);
    expect(await pinOf(projectId)).toMatchObject({
      latitude: null,
      positionSource: null,
      lookupStatus: "not_found",
    });
  });

  test("falha do serviço não vira 'não encontrado', e localizar pelo endereço tenta de novo", async () => {
    let down = true;
    fakeGeocoder(() => (down ? "error" : [{ lat: "-22.9", lon: "-43.2" }]));
    const { t, admin, settle, createProject, pinOf } = await seed();
    const projectId = await createProject("Obra 1801", 1801, "Rua das Laranjeiras, 10, Rio de Janeiro");
    await createProject("Obra sem endereço", 1802);
    // Uma obra que já tinha endereço antes de o mapa existir: nunca buscada.
    const legacyId = await t.run(async (ctx) =>
      ctx.db.insert("projects", {
        name: "Obra antiga",
        slug: "obra-antiga",
        address: "Rua Antiga, 5, Santos",
        floors: [],
        createdAt: T0,
      })
    );
    await settle();
    expect((await pinOf(projectId)).lookupStatus).toBe("failed");
    expect((await pinOf(legacyId)).lookupStatus).toBe("not_requested");

    down = false;
    expect(await admin.mutation(api.projects.locateByAddress, {})).toEqual({ scheduled: 2 });
    expect((await pinOf(legacyId)).lookupStatus).toBe("pending");
    await settle();
    expect(await pinOf(projectId)).toMatchObject({ latitude: -22.9, positionSource: "geocoded" });
    expect((await pinOf(legacyId)).positionSource).toBe("geocoded");
    // Nada mais a localizar: a obra sem endereço não entra na fila.
    expect(await admin.mutation(api.projects.locateByAddress, {})).toEqual({ scheduled: 0 });
  });

  test("pedir a busca de quem já está na fila não busca duas vezes", async () => {
    const queries = fakeGeocoder(() => [{ lat: "-23.5649", lon: "-46.6520" }]);
    const { admin, settle, createProject, pinOf } = await seed();
    const projectId = await createProject("Obra 1823", 1823, "Av. Paulista, 1000, São Paulo");
    // A busca automática ainda não rodou: a obra já espera na fila.
    expect(await admin.mutation(api.projects.locateByAddress, {})).toEqual({ scheduled: 0 });
    await settle();
    expect(queries).toEqual(["Av. Paulista, 1000, São Paulo"]);
    expect((await pinOf(projectId)).positionSource).toBe("geocoded");
  });

  test("as buscas de pedidos diferentes saem uma de cada vez, com o intervalo do serviço", async () => {
    const at: number[] = [];
    const queries = fakeGeocoder(() => {
      at.push(Date.now());
      return [];
    });
    const { admin, settle, createProject } = await seed();
    await createProject("Obra 1", 1, "Rua Um, 1, Santos - SP, 11010-000");
    await createProject("Obra 2", 2, "Rua Dois, 2, Santos");
    const third = await createProject("Obra 3", 3, "Rua Três, 3, Santos");
    // Trocar o endereço na espera: só o novo é buscado.
    await admin.mutation(api.projects.update, { projectId: third, address: "Rua Quatro, 4, Santos" });
    await settle();

    expect(queries).toEqual([
      "Rua Um, 1, Santos - SP, 11010-000",
      "Rua Um, 1, Santos - SP",
      "Rua Dois, 2, Santos",
      "Rua Quatro, 4, Santos",
    ]);
    for (let index = 1; index < at.length; index++) {
      expect(at[index] - at[index - 1]).toBeGreaterThanOrEqual(GEOCODER_SPACING_MS);
    }
  });

  test("localizar pelo endereço atende primeiro quem nunca foi buscado", async () => {
    fakeGeocoder(() => []);
    const { t, admin, pinOf } = await seed();
    // Uma rodada do trabalhador por obra: mais iterações que o padrão.
    const settle = () => t.finishAllScheduledFunctions(() => vi.runAllTimers(), 500);
    // 101 obras antigas com endereço que o serviço não acha.
    const ids = await t.run(async (ctx) => {
      const inserted = [];
      for (let index = 0; index < 101; index++) {
        inserted.push(
          await ctx.db.insert("projects", {
            name: `Obra antiga ${index}`,
            slug: `obra-antiga-${index}`,
            address: `Rua Antiga, ${index}, Santos`,
            floors: [],
            createdAt: T0,
          })
        );
      }
      return inserted;
    });
    const oldest = ids[0];

    expect(await admin.mutation(api.projects.locateByAddress, {})).toEqual({ scheduled: 100 });
    await settle();
    expect((await pinOf(oldest)).lookupStatus).toBe("not_requested");

    // A segunda rodada começa por quem ficou de fora, não pelas mesmas 100.
    expect(await admin.mutation(api.projects.locateByAddress, {})).toEqual({ scheduled: 100 });
    await settle();
    expect((await pinOf(oldest)).lookupStatus).toBe("not_found");
    const pins = await admin.query(api.projects.listMapPins, {});
    expect(pins.filter((pin) => pin.lookupStatus === "not_found")).toHaveLength(101);
  });

  test("mudar o endereço descarta a posição antiga e busca a nova", async () => {
    fakeGeocoder((query) =>
      query.includes("Paulista") ? [{ lat: "-23.56", lon: "-46.65" }] : [{ lat: "-23.59", lon: "-46.68" }]
    );
    const { admin, settle, createProject, pinOf } = await seed();
    const projectId = await createProject("Obra 1823", 1823, ADDRESS);
    await settle();

    await admin.mutation(api.projects.update, { projectId, address: "Av. Faria Lima, 3000, São Paulo" });
    expect(await pinOf(projectId)).toMatchObject({ latitude: null, lookupStatus: "pending" });
    await settle();
    expect(await pinOf(projectId)).toMatchObject({ latitude: -23.59, positionSource: "geocoded" });

    await admin.mutation(api.projects.update, { projectId, address: null });
    expect(await pinOf(projectId)).toMatchObject({
      address: null,
      latitude: null,
      lookupStatus: null,
    });
  });

  test("o pin marcado à mão vence a cerca e o endereço, e não é desfeito por uma busca", async () => {
    const queries = fakeGeocoder(() => [{ lat: "-23.56", lon: "-46.65" }]);
    const { t, admin, settle, createProject, pinOf } = await seed();
    const projectId = await createProject("Obra 1823", 1823, ADDRESS);
    await settle();

    await t.run(async (ctx) =>
      ctx.db.patch("projects", projectId, {
        geofence: { latitude: -23.5, longitude: -46.6, radiusMeters: 150 },
      })
    );
    expect(await pinOf(projectId)).toMatchObject({ latitude: -23.5, positionSource: "geofence" });

    await admin.mutation(api.projects.setLocation, {
      projectId,
      position: { latitude: -23.4, longitude: -46.5 },
    });
    expect(await pinOf(projectId)).toMatchObject({
      latitude: -23.4,
      longitude: -46.5,
      positionSource: "manual",
    });

    // Com pin manual, mudar o endereço não busca nada nem mexe no pin.
    const before = queries.length;
    await admin.mutation(api.projects.update, { projectId, address: "Rua Nova, 1, São Paulo" });
    await settle();
    expect(queries).toHaveLength(before);
    expect((await pinOf(projectId)).positionSource).toBe("manual");

    // Sem o pin manual, volta a valer a cerca e o endereço é buscado de novo.
    await admin.mutation(api.projects.setLocation, { projectId, position: null });
    expect((await pinOf(projectId)).positionSource).toBe("geofence");
    await settle();
    expect(queries).toHaveLength(before + 1);
  });

  test("setLocation recusa coordenadas fora da faixa e exige escrever em obras", async () => {
    fakeGeocoder(() => []);
    const { t, admin, createProject } = await seed();
    const projectId = await createProject("Obra 1823", 1823);
    await expect(
      admin.mutation(api.projects.setLocation, {
        projectId,
        position: { latitude: 91, longitude: 0 },
      })
    ).rejects.toThrow("Posição inválida");

    const buyer = await withUser(t, { clerkId: "buyer_map", roles: ["compras"] });
    await expect(
      buyer.mutation(api.projects.setLocation, {
        projectId,
        position: { latitude: -23, longitude: -46 },
      })
    ).rejects.toThrow();
    await expect(buyer.mutation(api.projects.locateByAddress, {})).rejects.toThrow();
  });

  test("obras arquivadas ficam fora do mapa", async () => {
    fakeGeocoder(() => [{ lat: "-23.56", lon: "-46.65" }]);
    const { t, admin, settle, createProject } = await seed();
    const projectId = await createProject("Obra 1823", 1823, ADDRESS);
    await settle();
    await t.run(async (ctx) => ctx.db.patch("projects", projectId, { archivedAt: T0 }));
    expect(await admin.query(api.projects.listMapPins, {})).toEqual([]);
  });
});

describe("addressSearchQueries", () => {
  test("busca o endereço inteiro e, havendo CEP, também sem ele", () => {
    expect(addressSearchQueries("  Rua A,  100  ")).toEqual(["Rua A, 100"]);
    expect(addressSearchQueries("Rua A, 100 - Centro, Campinas - SP, CEP: 13010-000")).toEqual([
      "Rua A, 100 - Centro, Campinas - SP, CEP: 13010-000",
      "Rua A, 100 - Centro, Campinas - SP",
    ]);
    expect(addressSearchQueries("13010000")).toEqual(["13010000"]);
    expect(addressSearchQueries("   ")).toEqual([]);
  });
});
