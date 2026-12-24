import { describe, expect, test } from "vitest";
import { api } from "../convex/_generated/api";
import type { Doc } from "../convex/_generated/dataModel";
import { setup, withUser } from "./helpers";

type Status = Doc<"equipment">["status"];

async function seed(realStatus: Status = "installing") {
  const t = setup();
  const admin = await withUser(t, { clerkId: "admin", roles: ["admin"] });
  const ids = await t.run(async (ctx) => {
    const now = Date.now();
    const projectId = await ctx.db.insert("projects", {
      name: "Obra",
      slug: "obra",
      floors: [],
      createdAt: now,
    });
    const towerId = await ctx.db.insert("towers", { projectId, name: "Torre A", order: 0, createdAt: now });
    const floorId = await ctx.db.insert("floors", { projectId, towerId, number: 1, label: "1º", createdAt: now });
    const environmentId = await ctx.db.insert("environments", {
      projectId,
      towerId,
      floorId,
      name: "Sala",
      order: 0,
      createdAt: now,
    });
    const equipmentId = await ctx.db.insert("equipment", {
      description: "Evaporadora",
      status: realStatus,
      createdAt: now,
    });
    const itemId = await ctx.db.insert("projectEquipment", {
      projectId,
      towerId,
      floorId,
      environmentId,
      system: "VRF 1",
      ambiente: "Sala",
      kind: "evaporadora",
      modelo: "",
      capacidade: "",
      status: "installing",
    });
    return { projectId, environmentId, equipmentId, itemId };
  });
  const read = () =>
    t.run(async (ctx) => {
      const item = (await ctx.db.get("projectEquipment", ids.itemId))!;
      const real = (await ctx.db.get("equipment", ids.equipmentId))!;
      return { planned: item.status, real: real.status, item };
    });
  const link = () =>
    admin.mutation(api.projectEquipment.linkEquipment, {
      itemId: ids.itemId,
      equipmentId: ids.equipmentId,
    });
  const log = async (status: Status) => {
    const photoId = await t.run((ctx) => ctx.storage.store(new Blob(["foto"])));
    await admin.mutation(api.maintenanceLogs.create, {
      equipmentId: ids.equipmentId,
      type: "maintenance",
      status,
      photoIds: [photoId],
    });
  };
  return { t, admin, ids, read, link, log };
}

describe("status do equipamento: vaga da obra e equipamento real", () => {
  test("vincular deixa os dois operacionais e com data de instalação", async () => {
    const { read, link } = await seed();
    await link();
    const { planned, real, item } = await read();
    expect([planned, real]).toEqual(["operational", "operational"]);
    expect(item.installedAt).toBeDefined();
    expect(item.installationDate).toBeDefined();
  });

  test.each(["warning", "error"] as const)("vincular não apaga o status %s registrado em campo", async (status) => {
    const { read, link } = await seed(status);
    await link();
    const { planned, real, item } = await read();
    expect([planned, real]).toEqual([status, status]);
    expect(item.installedAt).toBeDefined();
    expect(item.installationDate).toBeDefined();
  });

  test("registro de manutenção com erro tira a vaga de operacional e entra no histórico", async () => {
    const { admin, ids, read, link, log } = await seed();
    await link();
    await log("error");
    const { planned, real } = await read();
    expect([planned, real]).toEqual(["error", "error"]);

    const history = await admin.query(api.equipmentHistory.listForEquipment, { equipmentId: ids.itemId });
    expect(history).toContainEqual(
      expect.objectContaining({
        action: "status_changed",
        previousValue: "operational",
        newValue: "error",
      })
    );
  });

  test("registro em equipamento sem vaga muda só o equipamento", async () => {
    const { read, log } = await seed();
    await log("operational");
    const { planned, real } = await read();
    expect([planned, real]).toEqual(["installing", "operational"]);
  });

  test("editar o item planejado leva o status ao equipamento real", async () => {
    const { admin, ids, read, link } = await seed();
    await link();
    const edit = {
      itemId: ids.itemId,
      environmentId: ids.environmentId,
      kind: "evaporadora" as const,
    };
    await admin.mutation(api.projectEquipment.upsertInEnvironment, { ...edit, status: "warning" });
    const after = await read();
    expect([after.planned, after.real]).toEqual(["warning", "warning"]);
    // Edição sem status não mexe no status.
    await admin.mutation(api.projectEquipment.upsertInEnvironment, edit);
    const kept = await read();
    expect([kept.planned, kept.real]).toEqual(["warning", "warning"]);
  });

  test("desvincular devolve a vaga sem as datas do equipamento que saiu", async () => {
    const { admin, ids, read, link } = await seed();
    await link();
    await admin.mutation(api.projectEquipment.fieldAction, { itemId: ids.itemId, action: "test" });
    await admin.mutation(api.projectEquipment.unlinkEquipment, { itemId: ids.itemId });
    const { planned, real, item } = await read();
    expect([planned, real]).toEqual(["installing", "warning"]);
    expect(item.linkedEquipmentId).toBeUndefined();
    expect(item.installedAt).toBeUndefined();
    expect(item.installationDate).toBeUndefined();
    expect(item.testDate).toBeUndefined();
  });

  test("editar o equipamento real leva o status à vaga", async () => {
    const { admin, ids, read, link } = await seed();
    await link();
    await admin.mutation(api.equipment.update, { id: ids.equipmentId, status: "error" });
    const { planned, real } = await read();
    expect([planned, real]).toEqual(["error", "error"]);
  });

  test("vincular pelo equipamento real grava os dois lados do vínculo", async () => {
    const { t, admin, ids, read } = await seed("warning");
    await admin.mutation(api.equipment.update, {
      id: ids.equipmentId,
      projectEquipmentId: ids.itemId,
    });
    const { planned, real, item } = await read();
    expect([planned, real]).toEqual(["warning", "warning"]);
    expect(item.linkedEquipmentId).toBe(ids.equipmentId);

    const other = await t.run((ctx) =>
      ctx.db.insert("equipment", { status: "installing", createdAt: Date.now() })
    );
    await expect(
      admin.mutation(api.equipment.update, { id: other, projectEquipmentId: ids.itemId })
    ).rejects.toThrow("já tem um equipamento vinculado");

    // Apagar o ambiente solta o equipamento, sem deixar vínculo pendurado.
    await admin.mutation(api.environments.remove, { environmentId: ids.environmentId });
    const equipment = await t.run((ctx) => ctx.db.get("equipment", ids.equipmentId));
    expect(equipment?.projectEquipmentId).toBeUndefined();
  });
});
