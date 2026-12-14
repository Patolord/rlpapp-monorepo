import { PDFDocument } from "pdf-lib";
import { describe, expect, test } from "vitest";
import { api, internal } from "../convex/_generated/api";
import { setup, withUser } from "./helpers";

// projectDocuments:attachPdf — o caminho do MCP para anexar um documento à
// obra: o PDF chega em base64 ou por URL, sem URL de upload nem id de storage.

const T0 = Date.UTC(2026, 10, 2, 15);

async function seed() {
  const t = setup();
  const ids = await t.run(async (ctx) => {
    const projectId = await ctx.db.insert("projects", {
      name: "Obra 1823",
      slug: "obra-1823",
      legacyNumber: 1823,
      floors: [],
      createdAt: T0,
    });
    const otherProjectId = await ctx.db.insert("projects", {
      name: "Obra 1796",
      slug: "obra-1796",
      legacyNumber: 1796,
      floors: [],
      createdAt: T0,
    });
    return { projectId, otherProjectId };
  });
  const admin = await withUser(t, { clerkId: "admin_attach", roles: ["admin"] });
  return { t, admin, ...ids };
}

async function samplePdf() {
  const pdf = await PDFDocument.create();
  pdf.addPage();
  return await pdf.saveAsBase64();
}

// convex-test não grava o contentType que o backend real registra ao guardar o
// arquivo, e o cadastro exige "application/pdf". Por isso o caminho feliz é
// coberto em duas metades: a action até o storage (recusas, atalho da
// referência, limpeza) e a mutation interna que cadastra o arquivo guardado.
async function storePdf(t: ReturnType<typeof setup>) {
  return await t.run(async (ctx) => {
    const storageId = await ctx.storage.store(
      new Blob(["%PDF-1.4 teste"], { type: "application/pdf" })
    );
    await ctx.db.patch(
      "_storage" as never,
      storageId as never,
      { contentType: "application/pdf" } as never
    );
    return storageId;
  });
}

async function storedFileCount(t: ReturnType<typeof setup>) {
  return await t.run(async (ctx) => (await ctx.db.system.query("_storage").collect()).length);
}

describe("projectDocuments:attachPdf", () => {
  test("o arquivo guardado vira documento da obra, só para o escritório por padrão", async () => {
    const { t, admin, projectId } = await seed();
    const attached = await admin.mutation(internal.projectDocuments.commitAttachedPdf, {
      projectId,
      name: "Pedido 26.37787CO",
      storageId: await storePdf(t),
      externalSource: "co",
      externalId: "26.37787",
    });
    expect(attached.created).toBe(true);

    const documents = await admin.query(api.projectDocuments.listByProject, { projectId });
    expect(documents).toHaveLength(1);
    expect(documents[0]).toMatchObject({
      _id: attached.documentId,
      name: "Pedido 26.37787CO",
      technicianAccess: "none",
      externalSource: "CO",
      externalId: "26.37787",
    });
  });

  test("com a mesma referência devolve o documento existente sem ler a fonte", async () => {
    const { t, admin, projectId } = await seed();
    const args = {
      projectId,
      name: "Pedido 26.37787CO",
      externalSource: "CO",
      externalId: "26.37787",
    };
    const first = await admin.mutation(internal.projectDocuments.commitAttachedPdf, {
      ...args,
      storageId: await storePdf(t),
    });
    // Uma URL que não responderia passa: a fonte nem é lida.
    const second = await admin.action(api.projectDocuments.attachPdf, {
      ...args,
      sourceUrl: "https://files.example.com/pedido.pdf",
    });
    expect(second).toEqual({ documentId: first.documentId, created: false });
    expect(await storedFileCount(t)).toBe(1);
  });

  test("a referência de outra obra é recusada e o arquivo não fica guardado", async () => {
    const { t, admin, projectId, otherProjectId } = await seed();
    const ref = { externalSource: "CO", externalId: "26.37820" };
    await admin.mutation(internal.projectDocuments.commitAttachedPdf, {
      projectId,
      name: "Pedido 26.37820CO",
      storageId: await storePdf(t),
      ...ref,
    });
    await expect(
      admin.action(api.projectDocuments.attachPdf, {
        projectId: otherProjectId,
        name: "Pedido 26.37820CO",
        contentBase64: await samplePdf(),
        ...ref,
      })
    ).rejects.toThrow("outra obra");
    expect(await storedFileCount(t)).toBe(1);
  });

  test("update marca um documento já cadastrado com a referência, e o anexo passa a reconhecê-lo", async () => {
    const { t, admin, projectId } = await seed();
    const manual = await admin.mutation(internal.projectDocuments.commitAttachedPdf, {
      projectId,
      name: "Pedido lançado à mão",
      storageId: await storePdf(t),
    });
    const other = await admin.mutation(internal.projectDocuments.commitAttachedPdf, {
      projectId,
      name: "Outro pedido",
      storageId: await storePdf(t),
      externalSource: "CO",
      externalId: "26.37820",
    });
    await expect(
      admin.mutation(api.projectDocuments.update, {
        documentId: manual.documentId,
        externalSource: "CO",
        externalId: "26.37820",
      })
    ).rejects.toThrow(other.documentId);

    const ref = { externalSource: "CO", externalId: "26.37787" };
    await admin.mutation(api.projectDocuments.update, { documentId: manual.documentId, ...ref });
    const again = await admin.action(api.projectDocuments.attachPdf, {
      projectId,
      name: "Pedido 26.37787CO",
      contentBase64: await samplePdf(),
      ...ref,
    });
    expect(again).toEqual({ documentId: manual.documentId, created: false });
  });

  test("sem referência, cada arquivo vira um documento", async () => {
    const { t, admin, projectId } = await seed();
    const args = { projectId, name: "Ata de reunião" };
    const first = await admin.mutation(internal.projectDocuments.commitAttachedPdf, {
      ...args,
      storageId: await storePdf(t),
    });
    const second = await admin.mutation(internal.projectDocuments.commitAttachedPdf, {
      ...args,
      storageId: await storePdf(t),
    });
    expect(second.created).toBe(true);
    expect(second.documentId).not.toBe(first.documentId);
  });

  test("recusa fonte ausente, duas fontes e arquivo que não é PDF", async () => {
    const { t, admin, projectId } = await seed();
    const args = { projectId, name: "Pedido" };
    await expect(admin.action(api.projectDocuments.attachPdf, args)).rejects.toThrow(
      "somente uma fonte"
    );
    await expect(
      admin.action(api.projectDocuments.attachPdf, {
        ...args,
        contentBase64: await samplePdf(),
        sourceUrl: "https://files.example.com/pedido.pdf",
      })
    ).rejects.toThrow("somente uma fonte");
    await expect(
      admin.action(api.projectDocuments.attachPdf, {
        ...args,
        contentBase64: Buffer.from("isto não é um PDF").toString("base64"),
      })
    ).rejects.toThrow("PDF válido");
    expect(await storedFileCount(t)).toBe(0);
  });

  test("exige a permissão de escrever documentos, na action e no cadastro", async () => {
    const { t, projectId } = await seed();
    const buyer = await withUser(t, { clerkId: "buyer_attach", roles: ["compras"] });
    await expect(
      buyer.action(api.projectDocuments.attachPdf, {
        projectId,
        name: "Pedido",
        contentBase64: await samplePdf(),
      })
    ).rejects.toThrow();
    expect(await storedFileCount(t)).toBe(0);
    await expect(
      buyer.mutation(internal.projectDocuments.commitAttachedPdf, {
        projectId,
        name: "Pedido",
        storageId: await storePdf(t),
      })
    ).rejects.toThrow();
  });
});
