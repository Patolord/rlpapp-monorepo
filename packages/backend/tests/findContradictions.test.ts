import { describe, expect, test } from "vitest";
import { api, internal } from "../convex/_generated/api";
import { setup, withUser } from "./helpers";

const NOW = Date.UTC(2026, 5, 10, 15);

describe("registros gravados em contradição", () => {
  test("a consulta aponta só os contraditórios, e a próxima edição os acerta", async () => {
    const t = setup();
    const admin = await withUser(t, { clerkId: "admin", roles: ["admin"] });
    const { stale } = await t.run(async (ctx) => {
      const familyId = await ctx.db.insert("materialFamilies", {
        name: "Fita",
        nameNormalized: "fita",
        active: true,
        createdAt: NOW,
        updatedAt: NOW,
      });
      const base = { name: "Fita", familyId, unit: "un", createdAt: NOW };
      await ctx.db.insert("materials", { ...base, active: true, status: "active", variantLabel: "A" });
      const stale = await ctx.db.insert("materials", { ...base, active: true, status: "archived" });
      return { stale };
    });
    const find = () => t.query(internal.migrations.findContradictions, { table: "materials" });
    expect(await find()).toMatchObject({ found: [{ id: stale, fields: ["active"] }], isDone: true });

    await admin.mutation(api.materials.update, { materialId: stale, spec: "Rolo" });
    const after = await t.run((ctx) => ctx.db.get("materials", stale));
    expect(after).toMatchObject({ status: "archived", active: false });
    expect((await find()).found).toEqual([]);
  });

  test("funcionário, medição e vaga também são conferidos", async () => {
    const t = setup();
    for (const table of ["employees", "medicoes", "priceEvents", "projectEquipment"] as const) {
      const result = await t.query(internal.migrations.findContradictions, { table });
      expect(result).toMatchObject({ found: [], isDone: true });
    }
  });
});
