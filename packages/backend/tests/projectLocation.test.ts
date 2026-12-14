import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../convex/_generated/api";
import {
  ADDRESS_GEOCODER_VERSION,
  GEOCODER_SPACING_MS,
} from "../convex/model/engineering/addressGeocoder";
import { setup, withUser } from "./helpers";

// Obras no mapa: a posição sai sozinha do endereço da obra, achado pelo
// geocodificador (aqui, um fetch falso); a cerca do ponto e o pin corrigido à
// mão valem mais.

const T0 = Date.UTC(2026, 10, 2, 15);
const ADDRESS = "Av. Paulista, 1000 - Bela Vista, São Paulo - SP, 01310-100";
/** As buscas que o endereço acima gera, na ordem. */
const ADDRESS_QUERIES = [
  "Avenida Paulista, 1000, São Paulo, SP",
  "Avenida Paulista, 1000, Bela Vista, São Paulo, SP",
];
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

/** `place_rank` do Nominatim: 30 é o número da porta, 26 a rua. */
type Reply = { lat: string; lon: string; place_rank?: number }[] | "error";
type Search = { query: string; area: "anywhere" | "prefer_home" | "home" };

describe("obras no mapa", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  /**
   * O geocodificador responde conforme o texto buscado; guarda as buscas. A
   * consulta de CEP responde com `ceps` (CEP desconhecido: 404).
   */
  function fakeGeocoder(
    reply: (query: string, search: Search) => Reply,
    ceps: Record<string, { street?: string; city: string; state: string } | "error"> = {}
  ) {
    const queries: string[] = [];
    const searches: Search[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = new URL(String(input));
      expect(new Headers(init?.headers).get("User-Agent")).toMatch(/^rlpapp/);
      if (url.origin === "https://brasilapi.com.br") {
        const cep = ceps[url.pathname.split("/").at(-1) ?? ""];
        if (cep === "error") return new Response("busy", { status: 503 });
        return cep
          ? new Response(JSON.stringify(cep), { status: 200 })
          : new Response("{}", { status: 404 });
      }
      expect(url.origin).toBe("https://nominatim.openstreetmap.org");
      const query = url.searchParams.get("q") ?? "";
      const search: Search = {
        query,
        area: !url.searchParams.has("viewbox")
          ? "anywhere"
          : url.searchParams.get("bounded") === "1"
            ? "home"
            : "prefer_home",
      };
      queries.push(query);
      searches.push(search);
      const answer = reply(query, search);
      return answer === "error"
        ? new Response("busy", { status: 503 })
        : new Response(JSON.stringify(answer), { status: 200 });
    });
    // Não enumerável: `queries` continua comparável como uma lista de textos.
    Object.defineProperty(queries, "searches", { value: searches });
    return queries as string[] & { searches: Search[] };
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
    expect(queries).toEqual([ADDRESS_QUERIES[0]]);
    expect(await pinOf(projectId)).toMatchObject({
      latitude: -23.5649,
      longitude: -46.652,
      positionSource: "geocoded",
      positionApproximate: false,
      lookupStatus: null,
    });
  });

  test("endereço sem cidade: acha a rua pelo bairro e o número dentro da região da RLP", async () => {
    const queries = fakeGeocoder((_query, { area }) =>
      area === "home"
        ? [{ lat: "-23.5607", lon: "-46.6693", place_rank: 30 }]
        : [{ lat: "-23.5686", lon: "-46.6605", place_rank: 26 }]
    );
    const { settle, createProject, pinOf } = await seed();
    const projectId = await createProject("Lorena", 1771, "Alameda Lorena 2018, Jardins");
    await settle();
    expect(queries.searches).toEqual([
      { query: "Alameda Lorena, 2018, Jardins", area: "prefer_home" },
      { query: "Alameda Lorena, 2018", area: "home" },
    ]);
    expect(await pinOf(projectId)).toMatchObject({
      latitude: -23.5607,
      longitude: -46.6693,
      positionSource: "geocoded",
      positionApproximate: false,
    });
  });

  test("achou a rua mas não o número: o pin fica na rua, marcado como aproximado", async () => {
    // Outra rua de mesmo nome, longe da rua achada com o bairro, não serve.
    fakeGeocoder((_query, { area }) =>
      area === "home"
        ? [{ lat: "-23.9", lon: "-46.3", place_rank: 30 }]
        : [{ lat: "-23.5686", lon: "-46.6605", place_rank: 26 }]
    );
    const { settle, createProject, pinOf } = await seed();
    const projectId = await createProject("Lorena", 1771, "Alameda Lorena 99999, Jardins");
    const semNumero = await createProject("JSP", 1802, "Rua Carlos Aranha, Jardim São Paulo");
    await settle();
    expect(await pinOf(projectId)).toMatchObject({
      latitude: -23.5686,
      positionSource: "geocoded",
      positionApproximate: true,
    });
    // Endereço sem número: a rua é o melhor que há, e também é aproximado.
    expect(await pinOf(semNumero)).toMatchObject({
      latitude: -23.5686,
      positionApproximate: true,
    });
  });

  test("o CEP dá a cidade que o endereço não diz", async () => {
    const queries = fakeGeocoder(() => [{ lat: "-23.5955", lon: "-46.6893", place_rank: 30 }], {
      "04551060": { street: "Rua Funchal", city: "São Paulo", state: "SP" },
    });
    const { settle, createProject, pinOf } = await seed();
    const projectId = await createProject("E-Tower", 1810, "Rua Funchal, 418, sala 12, 04551-060");
    const onlyCep = await createProject("Só CEP", 1811, "04551-060");
    await settle();
    expect(queries.searches).toEqual([
      { query: "Rua Funchal, 418, São Paulo, SP", area: "anywhere" },
      { query: "Rua Funchal, São Paulo, SP", area: "anywhere" },
    ]);
    expect((await pinOf(projectId)).positionSource).toBe("geocoded");
    expect((await pinOf(onlyCep)).positionSource).toBe("geocoded");
  });

  test("consulta de CEP fora do ar não vira 'não encontrado'", async () => {
    fakeGeocoder(() => [], { "13010000": "error" });
    const { settle, createProject, pinOf } = await seed();
    const onlyCep = await createProject("Só CEP", 1811, "13010-000");
    const withStreet = await createProject("Sem cidade", 1812, "Rua Tal, 5, 13010-000");
    const unknownCep = await createProject("CEP que não existe", 1813, "99999-999");
    await settle();
    // Sem a cidade do CEP não dá para afirmar que o endereço não existe.
    expect((await pinOf(onlyCep)).lookupStatus).toBe("failed");
    expect((await pinOf(withStreet)).lookupStatus).toBe("failed");
    expect((await pinOf(unknownCep)).lookupStatus).toBe("not_found");
  });

  test("endereço não encontrado tenta as outras formas e fica marcado como não encontrado", async () => {
    const queries = fakeGeocoder(() => []);
    const { settle, createProject, pinOf } = await seed();
    const projectId = await createProject("Obra 1796", 1796, ADDRESS);
    await settle();
    expect(queries).toEqual(ADDRESS_QUERIES);
    expect(await pinOf(projectId)).toMatchObject({
      latitude: null,
      positionSource: null,
      lookupStatus: "not_found",
    });
  });

  test("falha do serviço não vira 'não encontrado', e a busca é refeita sozinha depois", async () => {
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
    // Quem acabou de falhar espera um pouco; quem nunca foi buscado entra já.
    expect(await admin.mutation(api.projects.locateByAddress, {})).toEqual({ scheduled: 1 });
    expect((await pinOf(legacyId)).lookupStatus).toBe("pending");
    await settle();
    expect((await pinOf(legacyId)).positionSource).toBe("geocoded");
    expect((await pinOf(projectId)).lookupStatus).toBe("failed");

    // Passado o intervalo, o cron refaz a busca que falhou.
    vi.setSystemTime(Date.now() + 10 * MINUTE);
    await t.mutation(internal.projectGeocoding.requestMissing, {});
    expect((await pinOf(projectId)).lookupStatus).toBe("pending");
    await settle();
    expect(await pinOf(projectId)).toMatchObject({ latitude: -22.9, positionSource: "geocoded" });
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
    expect(queries).toEqual(["Avenida Paulista, 1000, São Paulo"]);
    expect((await pinOf(projectId)).positionSource).toBe("geocoded");
  });

  test("endereço não encontrado só volta à fila depois de dias, ou quando a busca melhora", async () => {
    fakeGeocoder(() => []);
    const { t, admin, settle, createProject, pinOf } = await seed();
    const projectId = await createProject("Obra 1796", 1796, ADDRESS);
    await settle();
    expect((await pinOf(projectId)).lookupStatus).toBe("not_found");

    vi.setSystemTime(Date.now() + 6 * DAY);
    expect(await admin.mutation(api.projects.locateByAddress, {})).toEqual({ scheduled: 0 });
    vi.setSystemTime(Date.now() + 1 * DAY);
    expect(await admin.mutation(api.projects.locateByAddress, {})).toEqual({ scheduled: 1 });
    await settle();

    // Um "não encontrado" de uma versão anterior do geocodificador não espera.
    await t.run(async (ctx) =>
      ctx.db.patch("projects", projectId, {
        addressLookup: {
          address: ADDRESS,
          status: "not_found",
          checkedAt: Date.now(),
          version: ADDRESS_GEOCODER_VERSION - 1,
        },
      })
    );
    expect((await pinOf(projectId)).lookupStatus).toBe("not_requested");
    expect(await admin.mutation(api.projects.locateByAddress, {})).toEqual({ scheduled: 1 });
  });

  test("a posição achada por uma versão anterior do geocodificador é conferida pela atual", async () => {
    let down = true;
    fakeGeocoder(() => (down ? "error" : [{ lat: "-23.5607", lon: "-46.6693", place_rank: 30 }]));
    const { t, admin, settle, pinOf } = await seed();
    const projectId = await t.run(async (ctx) =>
      ctx.db.insert("projects", {
        name: "Lorena",
        slug: "lorena",
        address: "Alameda Lorena 2018, Jardins",
        location: { latitude: -10, longitude: -50, source: "geocoded", updatedAt: T0 },
        addressLookup: { address: "Alameda Lorena 2018, Jardins", status: "found", checkedAt: T0 },
        floors: [],
        createdAt: T0,
      })
    );
    expect(await admin.mutation(api.projects.locateByAddress, {})).toEqual({ scheduled: 1 });
    // Enquanto a busca não volta, o pin antigo continua no mapa.
    expect(await pinOf(projectId)).toMatchObject({ latitude: -10, positionSource: "geocoded" });
    await settle();
    // O serviço falhou: o pin antigo fica, e a conferência é refeita depois.
    expect(await pinOf(projectId)).toMatchObject({ latitude: -10, positionSource: "geocoded" });
    expect(await admin.mutation(api.projects.locateByAddress, {})).toEqual({ scheduled: 0 });
    down = false;
    vi.setSystemTime(Date.now() + 10 * MINUTE);
    expect(await admin.mutation(api.projects.locateByAddress, {})).toEqual({ scheduled: 1 });
    await settle();
    expect(await pinOf(projectId)).toMatchObject({ latitude: -23.5607, longitude: -46.6693 });
    expect(await admin.mutation(api.projects.locateByAddress, {})).toEqual({ scheduled: 0 });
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
      "Rua Um, 1, Santos, SP",
      "Rua Dois, 2, Santos",
      "Rua Dois, 2",
      "Rua Quatro, 4, Santos",
      "Rua Quatro, 4",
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

    // A segunda rodada é de quem ficou de fora, não das mesmas 100.
    expect(await admin.mutation(api.projects.locateByAddress, {})).toEqual({ scheduled: 1 });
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

  test("o pin corrigido à mão vence a cerca e o endereço, e não é desfeito por uma busca", async () => {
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
    // Pedir a busca dos endereços não altera cadastro: basta ler obras.
    const engineer = await withUser(t, { clerkId: "engineer_map", roles: ["engenheiro"] });
    expect(await engineer.mutation(api.projects.locateByAddress, {})).toEqual({ scheduled: 0 });
    const hr = await withUser(t, { clerkId: "hr_map", roles: ["rh"] });
    await expect(hr.mutation(api.projects.locateByAddress, {})).rejects.toThrow();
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
