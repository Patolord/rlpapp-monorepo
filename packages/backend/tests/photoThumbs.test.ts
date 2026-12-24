import { describe, expect, test, vi } from "vitest";
import { api } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { MAX_THUMB_BYTES } from "../convex/model/kernel/photoThumbs";
import { setup, withUser } from "./helpers";

type T = ReturnType<typeof setup>;

/** O convex-test não guarda o contentType do Blob: grava direto, como em materials.test. */
async function store(t: T, text: string, contentType = "image/jpeg"): Promise<Id<"_storage">> {
  return await t.run(async (ctx) => {
    const id = await ctx.storage.store(new Blob([text], { type: contentType }));
    await (ctx.db as unknown as {
      patch: (id: Id<"_storage">, value: { contentType: string }) => Promise<void>;
    }).patch(id, { contentType });
    return id;
  });
}

async function seedLog(t: T, photoIds: Id<"_storage">[]) {
  return await t.run(async (ctx) => {
    const equipmentId = await ctx.db.insert("equipment", { status: "operational", createdAt: 1 });
    await ctx.db.insert("maintenanceLogs", {
      equipmentId,
      technicianName: "Técnico Exemplo",
      status: "operational",
      photoIds,
      createdAt: 1,
    });
    return equipmentId;
  });
}

describe("miniaturas das fotos", () => {
  test("a lista traz a miniatura na posição da foto e null nas antigas", async () => {
    const t = setup();
    const user = await withUser(t, { clerkId: "tech", role: "qr_operator" });
    const [old, fresh, thumb] = [await store(t, "a"), await store(t, "b"), await store(t, "c")];
    await user.mutation(api.photoThumbs.register, { photoId: fresh, thumbId: thumb });

    const equipmentId = await seedLog(t, [old, fresh]);
    const [log] = await user.query(api.maintenanceLogs.listByEquipment, { equipmentId });
    expect(log.photoUrls).toHaveLength(2);
    expect(log.photoThumbUrls).toEqual([null, expect.any(String)]);
    expect(log.photoThumbUrls?.[1]).not.toBe(log.photoUrls[1]);
  });

  test("sem miniatura, a resposta é a mesma de antes", async () => {
    const t = setup();
    const user = await withUser(t, { clerkId: "tech", role: "qr_operator" });
    const equipmentId = await seedLog(t, [await store(t, "a")]);
    const [log] = await user.query(api.maintenanceLogs.listByEquipment, { equipmentId });
    expect(log).not.toHaveProperty("photoThumbUrls");
  });

  test("não troca a miniatura já ligada nem aceita foto antiga, arquivo grande ou que não é imagem", async () => {
    const t = setup();
    const user = await withUser(t, { clerkId: "tech", role: "qr_operator" });
    const photoId = await store(t, "a");
    const first = await store(t, "b");
    const register = (thumbId: Id<"_storage">) =>
      user.mutation(api.photoThumbs.register, { photoId, thumbId });

    await expect(register(await store(t, "x".repeat(MAX_THUMB_BYTES + 1)))).rejects.toThrow("inválida");
    await expect(register(await store(t, "pdf", "application/pdf"))).rejects.toThrow("inválida");
    await register(first);
    await register(await store(t, "c"));
    const rows = await t.run(async (ctx) => await ctx.db.query("photoThumbs").collect());
    expect(rows.map((row) => row.thumbId)).toEqual([first]);

    const late = await store(t, "d");
    vi.useFakeTimers({ now: Date.now() + 11 * 60 * 1000 });
    try {
      await expect(
        user.mutation(api.photoThumbs.register, { photoId: late, thumbId: await store(t, "e") })
      ).rejects.toThrow("junto com a foto");
    } finally {
      vi.useRealTimers();
    }
  });

  test("trocar a imagem do material apaga a foto e a miniatura", async () => {
    const t = setup();
    const user = await withUser(t, { clerkId: "admin", role: "admin" });
    const photoId = await store(t, "a");
    const thumbId = await store(t, "b");
    await user.mutation(api.photoThumbs.register, { photoId, thumbId });
    const materialId = await user.mutation(api.materials.create, { name: "Perfil", unit: "m", imageId: photoId });
    expect((await user.query(api.materials.get, { materialId }))?.imageThumbUrl).toEqual(expect.any(String));

    await user.mutation(api.materials.update, { materialId, imageId: null });
    const left = await t.run(async (ctx) => ({
      rows: await ctx.db.query("photoThumbs").collect(),
      files: await ctx.db.system.query("_storage").collect(),
    }));
    expect(left).toEqual({ rows: [], files: [] });
  });
});
