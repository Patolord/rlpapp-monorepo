import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../convex/_generated/api";
import type { Doc, Id } from "../convex/_generated/dataModel";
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

const people = async (t: TestConvex) => ({
  asEng: await withUser(t, { clerkId: "eng", roles: ["engenharia"], name: "Eng" }),
  asTech: await withUser(t, {
    clerkId: "tech",
    roles: ["qr_operator"],
    permissionGrants: ["ordens.campo"],
    name: "Técnico",
  }),
});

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

const addProject = (t: TestConvex, fields: Partial<Doc<"projects">> & { name: string }) =>
  t.run((ctx) => ctx.db.insert("projects", { floors: [], createdAt: NOW, ...fields }));

const order = (t: TestConvex, id: Id<"serviceOrders">) =>
  t.run(async (ctx) => (await ctx.db.get("serviceOrders", id))!);

const plan = {
  name: "Torre A",
  startCompetence: "2026-12",
  endCompetence: "2027-11",
  visitDay: 22,
  responsibleName: "Responsável",
  responsibleRegistry: "CREA 1",
  activities: [{ id: "a", label: "Limpar filtro", frequency: "monthly" as const }],
};

const visit = (clientId: string, at = NOW) => ({
  clientId,
  type: "preventive" as const,
  checkIn: { at },
  checkOut: { at },
  answers: [],
  equipmentChecks: [],
  report: "Limpeza",
  outcome: "done" as const,
});

describe("local da visita", () => {
  test("o cliente com um endereço ganha o local sozinho, e as visitas seguintes usam o mesmo", async () => {
    const t = setup();
    const { asEng, asTech } = await people(t);
    const customerId = await addCustomer(t, "Condomínio Jatobá", "Rua A, 10");
    const first = await asEng.mutation(api.serviceOrders.create, {
      type: "corrective",
      customerId,
      scheduledFor: NOW + DAY,
    });
    const [site] = await asEng.query(api.maintenanceSites.listOptions, { customerId });
    expect(site).toMatchObject({ name: "Condomínio Jatobá", address: "Rua A, 10" });
    expect(await order(t, first)).toMatchObject({
      siteId: site!._id,
      siteName: "Condomínio Jatobá",
      address: "Rua A, 10",
    });
    // O app antigo não manda o local.
    const second = await asTech.mutation(api.serviceOrdersField.complete, {
      ...visit("visita-0001"),
      customerId,
    });
    expect((await order(t, second)).siteId).toBe(site!._id);
    const detail = await asEng.query(api.maintenanceSites.get, { siteId: site!._id });
    expect(detail).toMatchObject({ lastVisitAt: NOW, hasPlan: false, hasRoutine: false });
    expect(detail!.orders).toHaveLength(2);
  });

  test("com vários locais usa o escolhido, reconhece o endereço e não adivinha o resto", async () => {
    const t = setup();
    const { asEng } = await people(t);
    const customerId = await addCustomer(t, "Rede Aurora", "Rua Matriz, 1");
    const otherCustomer = await addCustomer(t, "Outro");
    const add = (name: string, address: string) =>
      asEng.mutation(api.maintenanceSites.create, { customerId, name, address });
    const loja1 = await add("Loja 1", "Rua A, 10");
    const loja2 = await add("Loja 2", "Rua B, 20");
    await expect(add("loja 2", "Rua C")).rejects.toThrow("já tem um local");
    const open = async (fields: { siteId?: Id<"maintenanceSites">; address?: string }) => {
      const id = await asEng.mutation(api.serviceOrders.create, {
        type: "call",
        customerId,
        scheduledFor: NOW + DAY,
        ...fields,
      });
      const { siteId, address } = await order(t, id);
      return [siteId, address];
    };
    expect(await open({ siteId: loja2 })).toEqual([loja2, "Rua B, 20"]);
    expect(await open({ address: "rua a 10" })).toEqual([loja1, "rua a 10"]);
    expect(await open({})).toEqual([undefined, "Rua Matriz, 1"]);
    const foreign = await asEng.mutation(api.maintenanceSites.create, {
      customerId: otherCustomer,
      name: "Sede",
    });
    await expect(open({ siteId: foreign })).rejects.toThrow("outro cliente");
  });

  test("a visita feita sem sinal não se perde quando o local foi arquivado", async () => {
    const t = setup();
    const { asEng, asTech } = await people(t);
    const customerId = await addCustomer(t, "Rede Aurora");
    const old = await asEng.mutation(api.maintenanceSites.create, { customerId, name: "Loja 1" });
    const kept = await asEng.mutation(api.maintenanceSites.create, { customerId, name: "Loja 2" });
    await asEng.mutation(api.maintenanceSites.setActive, { siteId: old, active: false });
    const id = await asTech.mutation(api.serviceOrdersField.complete, {
      ...visit("visita-0001"),
      customerId,
      siteId: old,
    });
    expect(await order(t, id)).toMatchObject({ status: "completed", siteId: kept });
  });

  test("a OS com cliente digitado entra no local ao vincular o cadastro", async () => {
    const t = setup();
    const { asEng, asTech } = await people(t);
    const id = await asTech.mutation(api.serviceOrdersField.complete, {
      ...visit("visita-0001"),
      customerName: "jatoba",
    });
    expect((await order(t, id)).siteId).toBeUndefined();
    const customerId = await addCustomer(t, "Condomínio Jatobá", "Rua A, 10");
    await asEng.mutation(api.serviceOrders.linkToCustomer, { orderId: id, customerId });
    const [site] = await asEng.query(api.maintenanceSites.listOptions, { customerId });
    expect(await order(t, id)).toMatchObject({ siteId: site!._id, address: "Rua A, 10" });
  });
});

describe("local das rotinas e dos planos", () => {
  test("em lote, o cliente com vários locais ganha uma rotina por local", async () => {
    const t = setup();
    const { asEng } = await people(t);
    const chain = await addCustomer(t, "Rede Aurora");
    const single = await addCustomer(t, "Condomínio Jatobá", "Rua A, 10");
    for (const name of ["Loja 1", "Loja 2"]) {
      await asEng.mutation(api.maintenanceSites.create, {
        customerId: chain,
        name,
        address: `Rua ${name}`,
      });
    }
    const created = await asEng.mutation(api.maintenanceRoutines.create, {
      customerIds: [chain, single],
      frequency: "monthly",
      startCompetence: "2027-01",
    });
    expect(created).toBe(3);
    const orders = await t.run((ctx) => ctx.db.query("serviceOrders").take(20));
    expect(orders.map((o) => `${o.siteName} | ${o.address}`).sort()).toEqual([
      "Condomínio Jatobá | Rua A, 10",
      "Loja 1 | Rua Loja 1",
      "Loja 2 | Rua Loja 2",
    ]);

    // Criar de novo só alcança o local que ficou sem rotina.
    await asEng.mutation(api.maintenanceSites.create, { customerId: chain, name: "Loja 3" });
    const again = () =>
      asEng.mutation(api.maintenanceRoutines.create, {
        customerIds: [chain],
        frequency: "monthly",
        startCompetence: "2027-01",
      });
    expect(await again()).toBe(1);
    await expect(again()).rejects.toThrow("já tem rotina em todos os locais");
  });

  test("a preventiva aberta em campo assume a agendada do local escolhido", async () => {
    const t = setup();
    const { asEng, asTech } = await people(t);
    const customerId = await addCustomer(t, "Rede Aurora");
    const loja1 = await asEng.mutation(api.maintenanceSites.create, { customerId, name: "Loja 1" });
    await asEng.mutation(api.maintenanceSites.create, { customerId, name: "Loja 2" });
    await asEng.mutation(api.maintenanceRoutines.create, {
      customerIds: [customerId],
      frequency: "monthly",
      startCompetence: "2026-12",
      visitDay: 22,
    });
    const id = await asTech.mutation(api.serviceOrdersField.complete, {
      ...visit("visita-0001"),
      customerId,
      siteId: loja1,
    });
    expect(await order(t, id)).toMatchObject({ competence: "2026-12", siteId: loja1 });
  });

  test("corrigir o local leva nome e endereço às visitas agendadas; em uso, não arquiva", async () => {
    const t = setup();
    const { asEng } = await people(t);
    const customerId = await addCustomer(t, "Condomínio Jatobá", "Rua A, 10");
    const planId = await asEng.mutation(api.maintenancePlans.create, { customerId, ...plan });
    const [site] = await asEng.query(api.maintenanceSites.listOptions, { customerId });
    const siteId = site!._id;
    await asEng.mutation(api.maintenanceSites.update, {
      siteId,
      name: "Jatobá, Torre A",
      address: "Rua A, 12",
      notes: "Falar com a portaria",
    });
    const detail = await asEng.query(api.maintenancePlans.get, { planId });
    expect(detail).toMatchObject({ siteName: "Jatobá, Torre A", address: "Rua A, 12" });
    expect(detail!.visits.map((o) => [o.siteName, o.address])).toEqual([
      ["Jatobá, Torre A", "Rua A, 12"],
      ["Jatobá, Torre A", "Rua A, 12"],
    ]);
    const archive = () => asEng.mutation(api.maintenanceSites.setActive, { siteId, active: false });
    await expect(archive()).rejects.toThrow("Encerre antes");
    await asEng.mutation(api.maintenancePlans.close, { planId });
    await archive();
    expect(await asEng.query(api.maintenanceSites.listOptions, { customerId })).toEqual([]);
  });
});

describe("da obra para a manutenção", () => {
  async function finishedProject(t: TestConvex) {
    const builder = await addCustomer(t, "Construtora");
    const condo = await addCustomer(t, "Condomínio Jatobá");
    const projectId = await addProject(t, {
      name: "Ed. Jatobá",
      customerId: builder,
      address: "Rua A, 10",
      status: "completed",
    });
    const slot = {
      projectId,
      system: "VRF 1",
      ambiente: "Sala",
      kind: "evaporadora" as const,
      capacidade: "24.000 BTU/h",
    };
    const installed = await t.run((ctx) =>
      ctx.db.insert("projectEquipment", {
        ...slot,
        modelo: "XK-24",
        serialNumber: "SN1",
        status: "operational",
        installedAt: NOW,
      })
    );
    await t.run((ctx) =>
      ctx.db.insert("projectEquipment", { ...slot, modelo: "Pendente", status: "installing" })
    );
    return { builder, condo, projectId, installed };
  }

  test("cria o local para outro cliente, leva o que foi instalado ao PMOC e deixa a obra como está", async () => {
    const t = setup();
    const { asEng } = await people(t);
    const { condo, projectId, installed } = await finishedProject(t);
    const candidates = await asEng.query(api.maintenanceSites.projectsToReview, {});
    expect(candidates.map((item) => item.name)).toEqual(["Ed. Jatobá"]);

    const siteId = await asEng.mutation(api.maintenanceSites.handOver, {
      projectId,
      customerId: condo,
    });
    expect(await asEng.query(api.maintenanceSites.projectsToReview, {})).toEqual([]);
    const project = await t.run((ctx) => ctx.db.get("projects", projectId));
    expect(project).toMatchObject({ status: "completed", maintenanceSiteId: siteId });
    const site = await asEng.query(api.maintenanceSites.get, { siteId });
    expect(site).toMatchObject({ customerId: condo, name: "Ed. Jatobá", address: "Rua A, 10" });
    expect(site!.projects.map((item) => item._id)).toEqual([projectId]);
    expect(site!.equipment).toEqual([
      expect.objectContaining({ tag: null, description: "Evaporadora XK-24", serialNumber: "SN1" }),
    ]);

    const planId = await asEng.mutation(api.maintenancePlans.create, {
      customerId: condo,
      siteId,
      ...plan,
    });
    expect(await asEng.query(api.maintenancePlans.installedEquipment, { planId })).toHaveLength(1);
    const add = () =>
      asEng.mutation(api.maintenancePlans.addInstalledEquipment, {
        planId,
        projectEquipmentIds: [installed],
      });
    expect(await add()).toBe(1);
    await expect(add()).rejects.toThrow("não está disponível");
    const after = await asEng.query(api.maintenanceSites.get, { siteId });
    expect(after!.equipment).toEqual([
      expect.objectContaining({ tag: "AC-01", projectEquipmentId: installed, serialNumber: "SN1" }),
    ]);

    await asEng.mutation(api.maintenanceSites.releaseProject, { projectId });
    expect((await asEng.query(api.maintenanceSites.get, { siteId }))!.projects).toEqual([]);
  });

  test("quem cuida da manutenção não vê obras nem entrega uma", async () => {
    const t = setup();
    const { asEng } = await people(t);
    const { condo, projectId } = await finishedProject(t);
    const asCare = await withUser(t, {
      clerkId: "care",
      roles: [],
      permissionGrants: ["ordens.write"],
      name: "Manutenção",
    });
    const me = await asCare.query(api.users.getCurrentUser, {});
    expect(me?.permissions).toEqual(["ordens.read", "ordens.write"]);
    await expect(asCare.query(api.projects.list, {})).rejects.toThrow("obras.read");
    expect(await asCare.query(api.customers.list, { search: "Jatobá" })).toHaveLength(1);
    expect(await asCare.query(api.maintenanceSites.projectsToReview, {})).toEqual([]);
    await expect(
      asCare.mutation(api.maintenanceSites.handOver, { projectId, customerId: condo })
    ).rejects.toThrow("obras.write");
    const siteId = await asEng.mutation(api.maintenanceSites.handOver, {
      projectId,
      customerId: condo,
    });
    const site = await asCare.query(api.maintenanceSites.get, { siteId });
    expect(site!.projects).toEqual([]);
    expect(site!.equipment).toHaveLength(1);
  });
});

describe("registros de antes dos locais", () => {
  test("a migração só conta por padrão, liga o que dá para saber e não duplica", async () => {
    const t = setup();
    const { asEng } = await people(t);
    const customerId = await addCustomer(t, "Condomínio Jatobá", "Rua A, 10");
    const chain = await addCustomer(t, "Rede Aurora");
    for (const id of [customerId, chain]) {
      for (let i = 0; i < 2; i++) {
        await asEng.mutation(api.serviceOrders.create, {
          type: "call",
          customerId: id,
          scheduledFor: NOW + DAY,
        });
      }
    }
    await t.run(async (ctx) => {
      for (const row of await ctx.db.query("serviceOrders").take(20)) {
        await ctx.db.patch("serviceOrders", row._id, { siteId: undefined, siteName: undefined });
      }
      for (const site of await ctx.db.query("maintenanceSites").take(20)) {
        if (site.customerId === customerId) await ctx.db.delete("maintenanceSites", site._id);
      }
    });
    await asEng.mutation(api.maintenanceSites.create, { customerId: chain, name: "Loja 2" });
    const run = (apply: boolean) => t.mutation(internal.migrations.linkMaintenanceSites, { apply });
    const expected = {
      linked: 2,
      created: ["Condomínio Jatobá"],
      unknown: ["Rede Aurora · OS 3", "Rede Aurora · OS 4"],
      isDone: true,
    };
    const count = () => t.run(async (ctx) => (await ctx.db.query("maintenanceSites").take(20)).length);
    expect(await run(false)).toMatchObject(expected);
    expect(await count()).toBe(2);
    expect(await run(true)).toMatchObject(expected);
    expect(await count()).toBe(3);
    expect(await run(true)).toMatchObject({ linked: 0, created: [] });
  });
});
