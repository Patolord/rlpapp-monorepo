import { describe, expect, test } from "vitest";
import { api } from "../convex/_generated/api";
import { materialStatusOf } from "../convex/model/procurement/materialRecord";
import { setup, withUser } from "./helpers";

async function seed() {
  const t = setup();
  const admin = await withUser(t, { clerkId: "admin", roles: ["admin"] });
  const ids = await t.run(async (ctx) => {
    const now = Date.now();
    const familyId = await ctx.db.insert("materialFamilies", {
      name: "Fita PVC",
      nameNormalized: "fita pvc",
      category: "Acessórios",
      baseUnit: "un",
      active: true,
      createdAt: now,
      updatedAt: now,
    });
    const materialId = await ctx.db.insert("materials", {
      name: "Fita PVC",
      familyId,
      identityKey: "fita",
      unit: "un",
      active: true,
      status: "active",
      createdAt: now,
    });
    return { familyId, materialId };
  });
  const read = () => t.run(async (ctx) => (await ctx.db.get("materials", ids.materialId))!);
  return { t, admin, ...ids, read };
}

describe("situação do material", () => {
  test("arquivar por qualquer um dos campos muda os dois", async () => {
    const { admin, materialId, read } = await seed();
    await admin.mutation(api.materials.update, { materialId, status: "archived" });
    expect(await read()).toMatchObject({ status: "archived", active: false });
    await admin.mutation(api.materials.update, { materialId, status: "draft" });
    expect(await read()).toMatchObject({ status: "draft", active: true });
    await admin.mutation(api.materials.update, { materialId, active: false });
    expect(await read()).toMatchObject({ status: "archived", active: false });
    await admin.mutation(api.materials.update, { materialId, active: true });
    expect(await read()).toMatchObject({ status: "active", active: true });
  });

  test("com os dois campos em desacordo, vale o status", async () => {
    const { admin, materialId, read } = await seed();
    await admin.mutation(api.materials.update, { materialId, status: "archived", active: true });
    expect(await read()).toMatchObject({ status: "archived", active: false });
  });

  test("a leitura arquiva linhas antigas com só um dos campos", () => {
    expect(materialStatusOf({ active: true, status: "archived" })).toBe("archived");
    expect(materialStatusOf({ active: false, status: "active" })).toBe("archived");
    expect(materialStatusOf({ active: false })).toBe("archived");
    expect(materialStatusOf({ active: true })).toBe("active");
    expect(materialStatusOf({ active: true, status: "draft" })).toBe("draft");
  });
});

describe("revisão de preço", () => {
  test("revisado sempre sai da fila; incompleto é recusado dizendo o que falta", async () => {
    const { t, admin, materialId } = await seed();
    const now = Date.now();
    const eventId = await admin.mutation(api.priceEvents.add, {
      rawDescription: "Fita",
      unitPriceCents: 900,
      source: "manual",
      occurredAt: now,
    });
    const inQueue = async () => (await admin.query(api.priceEvents.reviewQueue, { now })).length;
    expect(await inQueue()).toBe(1);

    await expect(
      admin.mutation(api.priceEvents.updateReview, { eventId, reviewStatus: "reviewed", materialId })
    ).rejects.toThrow("informe o fornecedor e a unidade");
    const before = await t.run((ctx) => ctx.db.get("priceEvents", eventId));
    expect(before).toMatchObject({ reviewStatus: "unreviewed", needsReview: true });

    const supplierId = await t.run((ctx) =>
      ctx.db.insert("suppliers", { name: "Dufrio", active: true, createdAt: now })
    );
    await admin.mutation(api.priceEvents.updateReview, {
      eventId,
      reviewStatus: "reviewed",
      materialId,
      supplierId,
      unit: "un",
    });
    const after = await t.run((ctx) => ctx.db.get("priceEvents", eventId));
    expect(after).toMatchObject({ reviewStatus: "reviewed", needsReview: false });
    expect(await inQueue()).toBe(0);
  });
});
