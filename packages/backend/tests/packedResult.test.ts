import { isPackedValue, unpackValue } from "@rlpapp/shared/packedValue";
import { describe, expect, test } from "vitest";
import { api } from "../convex/_generated/api";
import { setup, withUser } from "./helpers";

const NOW = Date.parse("2026-12-15T15:00:00-03:00");

/** Uma obra com torre, andar, dois ambientes, três itens e dois clientes. */
async function seed() {
  const t = setup();
  const admin = await withUser(t, { clerkId: "adm", name: "Admin Exemplo", roles: ["admin", "director"] });
  const ids = await t.run(async (ctx) => {
    const customer = { active: true, createdAt: NOW };
    const customerId = await ctx.db.insert("customers", {
      ...customer, name: "Cliente Exemplo", nameNormalized: "cliente exemplo", legalName: "Cliente Exemplo Ltda",
    });
    await ctx.db.insert("customers", { ...customer, name: "Outro Exemplo", nameNormalized: "outro exemplo" });
    await ctx.db.insert("customers", { ...customer, name: "Inativo Exemplo", nameNormalized: "inativo exemplo", active: false });
    const project = { floors: [], createdAt: NOW };
    const projectId = await ctx.db.insert("projects", { ...project, name: "Obra Exemplo", legacyNumber: 1500, customerId, status: "in_progress" });
    await ctx.db.insert("projects", { ...project, name: "Obra Arquivada", status: "archived" });
    const base = { projectId, createdAt: NOW };
    const towerId = await ctx.db.insert("towers", { ...base, name: "Torre 1", order: 0 });
    const systemId = await ctx.db.insert("systems", { ...base, name: "VRF 1", type: "VRF" });
    const floorId = await ctx.db.insert("floors", { ...base, towerId, number: 1, label: "1º andar" });
    const room = { ...base, floorId, towerId };
    const environmentId = await ctx.db.insert("environments", { ...room, name: "101", order: 0, colSpan: 2 });
    await ctx.db.insert("environments", { ...room, name: "102", order: 1 });
    const equipment = { labelPhotoIds: [], createdAt: NOW };
    const linkedEquipmentId = await ctx.db.insert("equipment", { ...equipment, description: "Evaporadora 1", status: "operational" });
    await ctx.db.insert("equipment", { ...equipment, description: "Evaporadora 2", status: "error" });
    await ctx.db.insert("equipment", { ...equipment, description: "Evaporadora 3", status: "error" });
    await ctx.db.insert("qrCodes", { token: "~0", equipmentId: linkedEquipmentId, status: "active", projectId, createdAt: NOW });
    for (const status of ["operational", "installing", "installing"] as const) {
      await ctx.db.insert("projectEquipment", {
        projectId, system: "VRF 1", systemId, ambiente: "Sala", kind: "evaporadora", modelo: "M1", capacidade: "12.000 BTU",
        status, environmentId, towerId, floorId,
        linkedEquipmentId: status === "operational" ? linkedEquipmentId : undefined,
      });
    }
    return { projectId, customerId };
  });
  return { t, admin, ...ids };
}

describe("resposta compacta", () => {
  test("só vem compacta para quem pede, e aberta é igual à de sempre", async () => {
    const { admin, projectId } = await seed();
    const day = { date: "2026-12-15" };
    const pairs = await Promise.all([
      [admin.query(api.projects.list, {}), admin.query(api.projects.list, { packed: 1 })],
      [admin.query(api.projects.getHierarchy, { projectId }), admin.query(api.projects.getHierarchy, { projectId, packed: 1 })],
      [admin.query(api.portal.getProjectHierarchy, { projectId }), admin.query(api.portal.getProjectHierarchy, { projectId, packed: 1 })],
      [admin.query(api.projects.listTeams, {}), admin.query(api.projects.listTeams, { packed: 1 })],
      [admin.query(api.customers.list, {}), admin.query(api.customers.list, { packed: 1 })],
      [admin.query(api.equipment.list, {}), admin.query(api.equipment.list, { packed: 1 })],
      [admin.query(api.qrCodes.listByProject, { projectId }), admin.query(api.qrCodes.listByProject, { projectId, packed: 1 })],
      [admin.query(api.timeClock.getDay, day), admin.query(api.timeClock.getDay, { ...day, packed: 1 })],
      [admin.query(api.timeClock.getLiveStatus, day), admin.query(api.timeClock.getLiveStatus, { ...day, packed: 1 })],
    ].map((pair) => Promise.all(pair)));
    for (const [open, packed] of pairs) {
      expect(isPackedValue(open)).toBe(false);
      expect(isPackedValue(packed)).toBe(true);
      expect(isPackedValue(packed) && unpackValue(packed)).toEqual(open);
    }
  });

  test("pedir compacto não passa por cima da permissão", async () => {
    const { t } = await seed();
    const tech = await withUser(t, { clerkId: "tec", roles: ["qr_operator"] });
    await expect(tech.query(api.projects.list, { packed: 1 })).rejects.toThrow();
    await expect(tech.query(api.equipment.list, { packed: 1 })).rejects.toThrow();
    await expect(tech.query(api.payroll.getWorkspace, { year: 2026, paymentMonth: 12, packed: 1 })).rejects.toThrow();
    await expect(tech.query(api.timeClock.getDay, { date: "2026-12-15", packed: 1 })).rejects.toThrow();
  });

  test("o catálogo do MCP não oferece o argumento", async () => {
    const { admin } = await seed();
    const catalog = await admin.query(api.mcpCatalog.list, {});
    expect(catalog.filter((entry) => /\bpacked\b/.test(entry.signature))).toEqual([]);
  });
});

describe("consultas enxutas", () => {
  test("campos de escolha trazem os mesmos registros das listas completas", async () => {
    const { admin } = await seed();
    const pick = <T extends { _id: string; name: string }>(rows: T[]) => rows.map(({ _id, name }) => ({ _id, name }));
    expect(pick(await admin.query(api.projects.listOptions, {}))).toEqual(pick(await admin.query(api.projects.list, {})));
    expect(pick(await admin.query(api.customers.listOptions, {}))).toEqual(
      pick(await admin.query(api.customers.list, { activeOnly: true }))
    );
  });

  test("a busca de clientes devolve só os primeiros quando pedem limite", async () => {
    const { admin } = await seed();
    const all = await admin.query(api.customers.list, { search: "exemplo" });
    expect(all).toHaveLength(3);
    expect(await admin.query(api.customers.list, { search: "exemplo", limit: 2 })).toEqual(all.slice(0, 2));
  });

  test("contagem e páginas de equipamentos batem com a lista, com o mesmo acesso", async () => {
    const { t, admin } = await seed();
    expect(await admin.query(api.equipment.counts, {})).toEqual({ total: 3, installing: 0, operational: 1, warning: 0, error: 2 });
    const all = await admin.query(api.equipment.list, {});
    const first = await admin.query(api.equipment.listPage, { paginationOpts: { numItems: 2, cursor: null } });
    expect(first.page).toEqual(all.slice(0, 2));
    const tech = await withUser(t, { clerkId: "tec", roles: ["qr_operator"] });
    await expect(tech.query(api.equipment.counts, {})).rejects.toThrow();
    await expect(tech.query(api.equipment.listPage, { paginationOpts: { numItems: 2, cursor: null } })).rejects.toThrow();
  });

  test("o resumo da obra conta os equipamentos de cada ambiente", async () => {
    const { admin, projectId } = await seed();
    expect(await admin.query(api.projects.getOutline, { projectId })).toEqual({
      systems: [{ name: "VRF 1", type: "VRF" }],
      towers: [
        {
          name: "Torre 1",
          floors: [
            {
              number: 1,
              label: "1º andar",
              environments: [
                { name: "101", colSpan: 2, rowSpan: null, equipmentCount: 3 },
                { name: "102", colSpan: null, rowSpan: null, equipmentCount: 0 },
              ],
            },
          ],
        },
      ],
    });
  });

  test("os totais do ponto são os do agora, e só para quem lê o ponto", async () => {
    const { t, admin } = await seed();
    const live = await admin.query(api.timeClock.getLiveStatus, { date: "2026-12-15" });
    expect(await admin.query(api.timeClock.getLiveSummary, { date: "2026-12-15" })).toEqual(live.summary);
    const engineer = await withUser(t, { clerkId: "eng", roles: ["engenheiro"] });
    await expect(engineer.query(api.timeClock.getLiveSummary, { date: "2026-12-15" })).rejects.toThrow();
  });
});
