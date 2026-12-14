import dns from "node:dns";
import { EventEmitter } from "node:events";
import https from "node:https";
import { Readable } from "node:stream";
import { PDFDocument } from "pdf-lib";
import { afterEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { READ_ONLY_AGENT_TOKEN_MESSAGE } from "../convex/lib/agentTokens";
import { assertSafePdfSourceUrl, loadWorkspacePdf, lookupPdfHost, MAX_MCP_PDF_SOURCE_BYTES } from "../convex/model/procurement/takeoffPdfSource";
import { setup, withUser } from "./helpers";

async function samplePdf() {
  const pdf = await PDFDocument.create();
  pdf.addPage();
  pdf.addPage();
  return await pdf.saveAsBase64();
}

async function storeBlob(
  t: ReturnType<typeof setup>,
  content: string,
  contentType = "application/json"
): Promise<Id<"_storage">> {
  return await t.run(async (ctx) => {
    return await ctx.storage.store(new Blob([content], { type: contentType }));
  });
}

describe("takeoffWorkspaces", () => {
  test("bloqueia quem não tem permissão takeoff.use", async () => {
    const t = setup();
    const client = await withUser(t, {
      clerkId: "user_client_1",
      roles: ["client"],
    });

    await expect(client.query(api.takeoffWorkspaces.list, {})).rejects.toThrow();
    await expect(
      client.mutation(api.takeoffWorkspaces.create, {
        name: "Teste",
        client: "Cliente",
        site: "Obra",
        proposalNumber: "",
        estimator: "Ana",
        system: "VRF",
        externalId: "proj-1",
        drawingCount: 0,
        itemCount: 0,
      })
    ).rejects.toThrow();
  });

  test("cria, lista, carrega, anexa PDFs, salva com revisão otimista e apaga", async () => {
    const t = setup();
    const user = await withUser(t, {
      clerkId: "user_takeoff_1",
      name: "Ana Orçamentista",
      roles: ["takeoff"],
    });

    const initialJsonId = await storeBlob(t, JSON.stringify({ id: "proj-1", name: "Obra Alpha" }));
    const created = await user.mutation(api.takeoffWorkspaces.create, {
      name: "Obra Alpha",
      client: "Construtora Beta",
      site: "Torre Norte",
      proposalNumber: "PROP-001",
      estimator: "Ana Orçamentista",
      system: "VRF",
      externalId: "proj-1",
      drawingCount: 0,
      itemCount: 0,
      projectStorageId: initialJsonId,
    });
    expect(created.revision).toBe(1);

    const listed = await user.query(api.takeoffWorkspaces.list, {});
    expect(listed).toHaveLength(1);
    expect(listed[0]?.name).toBe("Obra Alpha");
    expect(listed[0]?.createdByName).toBe("Ana Orçamentista");

    // Anexa planta PDF
    const pdfStorageId = await storeBlob(t, "%PDF-1.7 fake", "application/pdf");
    const registered = await user.mutation(api.takeoffWorkspaces.registerPdf, {
      workspaceId: created.id,
      storageId: pdfStorageId,
      fileName: "1o-pavimento.pdf",
      contentType: "application/pdf",
    });
    expect(registered.storageId).toBe(pdfStorageId);
    expect(registered.url).toBeTruthy();

    // Carrega detalhes + URL do projeto e da planta
    const detail = await user.query(api.takeoffWorkspaces.get, { id: created.id });
    expect(detail.projectUrl).toBeTruthy();
    expect(detail.files).toHaveLength(1);
    expect(detail.files[0]?.fileName).toBe("1o-pavimento.pdf");
    expect(detail.files[0]?.url).toBeTruthy();

    // URL individual respeita pertencimento ao workspace
    const fileUrl = await user.query(api.takeoffWorkspaces.getFileUrl, {
      workspaceId: created.id,
      storageId: pdfStorageId,
    });
    expect(fileUrl).toBeTruthy();

    // Salva nova revisão e limpa blob antigo
    const secondJsonId = await storeBlob(
      t,
      JSON.stringify({ id: "proj-1", name: "Obra Alpha Rev 2" })
    );
    const saved = await user.mutation(api.takeoffWorkspaces.save, {
      id: created.id,
      projectStorageId: secondJsonId,
      expectedRevision: 1,
      name: "Obra Alpha Rev 2",
      client: "Construtora Beta",
      site: "Torre Norte",
      proposalNumber: "PROP-001",
      estimator: "Ana Orçamentista",
      system: "VRF",
      externalId: "proj-1",
      drawingCount: 1,
      itemCount: 12,
    });
    expect(saved.revision).toBe(2);

    // Revisão desatualizada rejeita com conflito
    const staleJsonId = await storeBlob(t, JSON.stringify({ id: "proj-1" }));
    await expect(
      user.mutation(api.takeoffWorkspaces.save, {
        id: created.id,
        projectStorageId: staleJsonId,
        expectedRevision: 1,
        name: "Conflito",
        client: "",
        site: "",
        proposalNumber: "",
        estimator: "",
        system: "",
        externalId: "proj-1",
        drawingCount: 1,
        itemCount: 12,
      })
    ).rejects.toThrow();

    // Arquivar oculta da listagem padrão, mas aparece com includeArchived
    await user.mutation(api.takeoffWorkspaces.setArchived, {
      id: created.id,
      archived: true,
    });
    expect(await user.query(api.takeoffWorkspaces.list, {})).toHaveLength(0);
    expect(
      await user.query(api.takeoffWorkspaces.list, { includeArchived: true })
    ).toHaveLength(1);

    // Remover apaga o workspace
    await user.mutation(api.takeoffWorkspaces.remove, { id: created.id });
    expect(
      await user.query(api.takeoffWorkspaces.list, { includeArchived: true })
    ).toHaveLength(0);
  });

  test("não permite resolver URL de arquivo que pertence a outro workspace", async () => {
    const t = setup();
    const user = await withUser(t, {
      clerkId: "user_takeoff_2",
      roles: ["takeoff"],
    });

    const wsA = await user.mutation(api.takeoffWorkspaces.create, {
      name: "A",
      client: "",
      site: "",
      proposalNumber: "",
      estimator: "",
      system: "",
      externalId: "a",
      drawingCount: 0,
      itemCount: 0,
    });
    const wsB = await user.mutation(api.takeoffWorkspaces.create, {
      name: "B",
      client: "",
      site: "",
      proposalNumber: "",
      estimator: "",
      system: "",
      externalId: "b",
      drawingCount: 0,
      itemCount: 0,
    });

    const pdfA = await storeBlob(t, "%PDF-1.7 A", "application/pdf");
    await user.mutation(api.takeoffWorkspaces.registerPdf, {
      workspaceId: wsA.id,
      storageId: pdfA,
      fileName: "a.pdf",
    });

    await expect(
      user.query(api.takeoffWorkspaces.getFileUrl, {
        workspaceId: wsB.id,
        storageId: pdfA,
      })
    ).rejects.toThrow();
  });

  test("create preenche externalId, contagens e estimator quando omitidos", async () => {
    const t = setup();
    const user = await withUser(t, {
      clerkId: "user_takeoff_create",
      name: "Ana Orçamentista",
      roles: ["takeoff"],
    });

    const created = await user.mutation(api.takeoffWorkspaces.create, {
      name: "Obra Nova",
      client: "Cliente Z",
    });
    expect(created.revision).toBe(1);

    const detail = await user.query(api.takeoffWorkspaces.get, { id: created.id });
    expect(detail.name).toBe("Obra Nova");
    expect(detail.client).toBe("Cliente Z");
    expect(detail.externalId.length).toBeGreaterThan(8);
    expect(detail.drawingCount).toBe(0);
    expect(detail.itemCount).toBe(0);
    expect(detail.estimator).toBe("Ana Orçamentista");
  });

  test("update altera só os campos enviados; archive e restore escondem da lista", async () => {
    const t = setup();
    const user = await withUser(t, {
      clerkId: "user_takeoff_update",
      roles: ["takeoff"],
    });
    const created = await user.mutation(api.takeoffWorkspaces.create, {
      name: "Antes",
      client: "Alpha",
      site: "Torre",
    });

    const updated = await user.mutation(api.takeoffWorkspaces.update, {
      id: created.id,
      name: "Depois",
    });
    expect(updated.revision).toBe(2);
    expect(await user.mutation(api.takeoffWorkspaces.update, {
      id: created.id, name: "Depois",
    })).toEqual(updated);
    const after = await user.query(api.takeoffWorkspaces.get, { id: created.id });
    expect(after.name).toBe("Depois");
    expect(after.client).toBe("Alpha");
    expect(after.site).toBe("Torre");

    await user.mutation(api.takeoffWorkspaces.archive, { id: created.id });
    expect(await user.query(api.takeoffWorkspaces.list, {})).toHaveLength(0);
    expect(
      await user.query(api.takeoffWorkspaces.list, { includeArchived: true })
    ).toHaveLength(1);

    await user.mutation(api.takeoffWorkspaces.restore, { id: created.id });
    expect(await user.query(api.takeoffWorkspaces.list, {})).toHaveLength(1);

    const beforeRetry = await user.query(api.takeoffWorkspaces.get, { id: created.id });
    await user.mutation(api.takeoffWorkspaces.archive, { id: created.id });
    const archived = await user.query(api.takeoffWorkspaces.get, { id: created.id });
    await user.mutation(api.takeoffWorkspaces.archive, { id: created.id });
    const archivedAgain = await user.query(api.takeoffWorkspaces.get, { id: created.id });
    expect(archivedAgain.archivedAt).toBe(archived.archivedAt);
    expect(archivedAgain.updatedAt).toBe(archived.updatedAt);
    expect(archived.updatedAt).toBeGreaterThanOrEqual(beforeRetry.updatedAt);

    await user.mutation(api.takeoffWorkspaces.restore, { id: created.id });
    const restored = await user.query(api.takeoffWorkspaces.get, { id: created.id });
    await user.mutation(api.takeoffWorkspaces.restore, { id: created.id });
    const restoredAgain = await user.query(api.takeoffWorkspaces.get, { id: created.id });
    expect(restoredAgain.updatedAt).toBe(restored.updatedAt);
    expect(restoredAgain.archivedAt).toBeUndefined();
  });

  test("update não altera externalId", async () => {
    const t = setup();
    const user = await withUser(t, {
      clerkId: "user_takeoff_extid",
      roles: ["takeoff"],
    });
    const created = await user.mutation(api.takeoffWorkspaces.create, {
      name: "Fixo",
      externalId: "budget-id-1",
    });
    await user.mutation(api.takeoffWorkspaces.update, {
      id: created.id,
      name: "Novo nome",
    });
    const after = await user.query(api.takeoffWorkspaces.get, { id: created.id });
    expect(after.externalId).toBe("budget-id-1");
    expect(after.name).toBe("Novo nome");
  });

  test("attachPdf com contentBase64 registra a planta e cria o JSON do levantamento", async () => {
    const t = setup();
    const user = await withUser(t, {
      clerkId: "user_takeoff_pdf",
      roles: ["takeoff"],
    });
    const created = await user.mutation(api.takeoffWorkspaces.create, {
      name: "Com planta",
    });

    const attached = await user.action(api.takeoffWorkspaces.attachPdf, {
      workspaceId: created.id,
      fileName: "pavimento.pdf",
      contentBase64: await samplePdf(),
    });
    expect(attached.fileName).toBe("pavimento.pdf");
    expect(attached.sizeBytes).toBeGreaterThan(0);
    expect(attached.drawingCount).toBe(1);
    expect(attached.drawingId).toBeTruthy();
    expect(attached).not.toHaveProperty("storageId");

    const detail = await user.query(api.takeoffWorkspaces.get, { id: created.id });
    expect(detail.revision).toBe(2);
    expect(detail.drawingCount).toBe(1);
    expect(detail.files).toHaveLength(1);
    expect(detail.files[0]?.fileName).toBe("pavimento.pdf");
    expect(detail.files[0]?.contentType).toBe("application/pdf");
    const json = await t.run(async (ctx) => (await ctx.storage.get(detail.projectStorageId!))!.text());
    expect(JSON.parse(json).drawings[0].pages).toHaveLength(2);
    expect(detail.projectUrl).toBeTruthy();
  });

  test("registro duplicado devolve o nome já gravado", async () => {
    const t = setup();
    const user = await withUser(t, {
      clerkId: "user_takeoff_dup",
      roles: ["takeoff"],
    });
    const created = await user.mutation(api.takeoffWorkspaces.create, { name: "Dup" });
    const storageId = await storeBlob(t, "%PDF-1.7", "application/pdf");
    const first = await user.mutation(api.takeoffWorkspaces.registerPdf, {
      workspaceId: created.id,
      storageId,
      fileName: "a.pdf",
    });
    const second = await user.mutation(api.takeoffWorkspaces.registerPdf, {
      workspaceId: created.id,
      storageId,
      fileName: "b.pdf",
    });
    expect(second.id).toBe(first.id);
    expect(second.fileName).toBe("a.pdf");
    const detail = await user.query(api.takeoffWorkspaces.get, { id: created.id });
    expect(detail.files).toHaveLength(1);
    expect(detail.files[0]?.fileName).toBe("a.pdf");
  });

  test("anexar PDF não apaga o JSON ainda referenciado por outro workspace", async () => {
    const t = setup();
    const user = await withUser(t, {
      clerkId: "user_takeoff_shared",
      roles: ["takeoff"],
    });
    const projectStorageId = await storeBlob(
      t,
      JSON.stringify({ version: 4, drawings: [] })
    );
    const a = await user.mutation(api.takeoffWorkspaces.create, {
      name: "A",
      projectStorageId,
    });
    const b = await user.mutation(api.takeoffWorkspaces.create, {
      name: "B",
      projectStorageId,
    });
    await user.action(api.takeoffWorkspaces.attachPdf, {
      workspaceId: a.id,
      fileName: "nova.pdf",
      contentBase64: await samplePdf(),
    });
    const other = await user.query(api.takeoffWorkspaces.get, { id: b.id });
    expect(other.projectStorageId).toBe(projectStorageId);
    const json = await t.run(async (ctx) =>
      (await ctx.storage.get(projectStorageId))!.text()
    );
    expect(JSON.parse(json)).toEqual({ version: 4, drawings: [] });
    await user.mutation(api.takeoffWorkspaces.remove, { id: b.id });
    expect(await t.run(async (ctx) => ctx.storage.get(projectStorageId))).toBeNull();
  });

  test("recusa a 501ª planta sem substituir o projeto", async () => {
    const t = setup();
    const user = await withUser(t, { clerkId: "takeoff_limit", roles: ["takeoff"] });
    const { id } = await user.mutation(api.takeoffWorkspaces.create, {});
    const storageId = await storeBlob(t, "pdf", "application/pdf");
    await t.run(async (ctx) => {
      const workspace = await ctx.db.get("takeoffWorkspaces", id);
      for (let i = 0; i < 500; i++) {
        await ctx.db.insert("takeoffWorkspaceFiles", {
          workspaceId: id, storageId, fileName: `${i}.pdf`, sizeBytes: 3,
          contentType: "application/pdf", uploadedByUserId: workspace!.createdByUserId, createdAt: i,
        });
      }
    });
    await expect(user.action(api.takeoffWorkspaces.attachPdf, {
      workspaceId: id, fileName: "extra.pdf", contentBase64: await samplePdf(),
    })).rejects.toThrow("500 plantas");
    expect((await user.query(api.takeoffWorkspaces.list, {}))[0]?.revision).toBe(1);
  });

  test("a confirmação de um anexo desatualizado preserva a edição concorrente", async () => {
    const t = setup();
    const user = await withUser(t, { clerkId: "takeoff_concurrent", roles: ["takeoff"] });
    const { id, revision } = await user.mutation(api.takeoffWorkspaces.create, { name: "Original" });
    const storageId = await storeBlob(t, "%PDF-1.7", "application/pdf");
    const projectStorageId = await storeBlob(t, '{"version":4,"drawings":[]}');
    await user.mutation(api.takeoffWorkspaces.update, { id, name: "Alterado" });
    await expect(user.mutation(internal.takeoffWorkspaces.commitAttachedPdf, {
      workspaceId: id, storageId, projectStorageId, fileName: "antiga.pdf",
      expectedRevision: revision, drawingId: "d1", drawingCount: 1,
    })).rejects.toThrow("WORKSPACE_CONFLICT");
    const current = await user.query(api.takeoffWorkspaces.get, { id });
    expect(current).toMatchObject({ name: "Alterado", revision: 2, files: [], drawingCount: 0 });
    expect(current.projectStorageId).toBeUndefined();
  });

  test.each(["", "{", "null", '{"version":4,"drawings":{}}', '{"version":2,"pdfPath":"old.pdf"}'])(
    "não sobrescreve um projeto ilegível ou incompatível (%s)",
    async (json) => {
      const t = setup();
      const user = await withUser(t, { clerkId: "takeoff_invalid", roles: ["takeoff"] });
      const projectStorageId = await storeBlob(t, json);
      const { id } = await user.mutation(api.takeoffWorkspaces.create, { projectStorageId });
      await expect(user.action(api.takeoffWorkspaces.attachPdf, {
        workspaceId: id, fileName: "nova.pdf", contentBase64: await samplePdf(),
      })).rejects.toThrow("Abra e salve");
      const current = await user.query(api.takeoffWorkspaces.get, { id });
      expect(current).toMatchObject({ revision: 1, files: [], projectStorageId });
      expect(current.projectUrl).toBeTruthy();
    }
  );

  test("o segundo anexo preserva a primeira planta e as medições", async () => {
    const t = setup();
    const user = await withUser(t, { clerkId: "takeoff_append", roles: ["takeoff"] });
    const before = { version: 4, drawings: [{ id: "original" }], measurements: [{ id: "m" }] };
    const projectStorageId = await storeBlob(t, JSON.stringify(before));
    const { id } = await user.mutation(api.takeoffWorkspaces.create, { projectStorageId });
    await user.action(api.takeoffWorkspaces.attachPdf, {
      workspaceId: id, fileName: "nova.pdf", contentBase64: await samplePdf(),
    });
    const current = await user.query(api.takeoffWorkspaces.get, { id });
    const json = await t.run(async (ctx) => (await ctx.storage.get(current.projectStorageId!))!.text());
    const after = JSON.parse(json);
    expect(after.drawings).toHaveLength(2);
    expect(after.drawings[0]).toEqual(before.drawings[0]);
    expect(after.measurements).toEqual(before.measurements);
  });

  test("attachPdf recusa quem não tem takeoff.use, token somente-leitura e PDF inválido", async () => {
    const t = setup();
    const user = await withUser(t, {
      clerkId: "user_takeoff_guards",
      name: "Ana",
      roles: ["takeoff"],
    });
    const created = await user.mutation(api.takeoffWorkspaces.create, { name: "Guards" });

    const client = await withUser(t, {
      clerkId: "user_client_pdf",
      roles: ["client"],
    });
    await expect(
      client.action(api.takeoffWorkspaces.attachPdf, {
        workspaceId: created.id,
        fileName: "x.pdf",
        contentBase64: btoa("%PDF-1.7 x"),
      })
    ).rejects.toThrow();

    await expect(
      user.action(api.takeoffWorkspaces.attachPdf, {
        workspaceId: created.id,
        fileName: "x.pdf",
        contentBase64: btoa("not a pdf"),
      })
    ).rejects.toThrow();

    await expect(
      user.action(api.takeoffWorkspaces.attachPdf, {
        workspaceId: created.id,
        fileName: "x.pdf",
      })
    ).rejects.toThrow();

    await expect(user.action(api.takeoffWorkspaces.attachPdf, {
      workspaceId: created.id, fileName: "incompleta.pdf", contentBase64: btoa("%PDF-1.7"),
    })).rejects.toThrow("PDF válido");
    expect((await user.query(api.takeoffWorkspaces.get, { id: created.id })).files).toEqual([]);

    const readOnly = await user.action(api.agentTokens.create, {
      name: "Leitura",
      permission: "read_only",
    });
    const asAgent = t.withIdentity({
      subject: "user_takeoff_guards",
      "agent_token.id": readOnly.id,
      "agent_token.permission": "read_only",
    });
    await expect(
      asAgent.action(api.takeoffWorkspaces.attachPdf, {
        workspaceId: created.id,
        fileName: "x.pdf",
        contentBase64: btoa("%PDF-1.7 x"),
      })
    ).rejects.toThrow(READ_ONLY_AGENT_TOKEN_MESSAGE);
  });
});

describe("sourceUrl de planta PDF", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  test("recusa http, localhost e IP privado", () => {
    expect(() => assertSafePdfSourceUrl("http://files.example.com/a.pdf")).toThrow();
    expect(() => assertSafePdfSourceUrl("https://localhost/a.pdf")).toThrow();
    expect(() => assertSafePdfSourceUrl("https://192.168.0.10/a.pdf")).toThrow();
    expect(() => assertSafePdfSourceUrl("https://10.0.0.2/a.pdf")).toThrow();
    expect(assertSafePdfSourceUrl("https://files.example.com/a.pdf").hostname).toBe(
      "files.example.com"
    );
  });

  function mockDownload(chunks: Iterable<Uint8Array>, statusCode = 200, headers = {}) {
    const response = Object.assign(Readable.from(chunks), { statusCode, headers });
    const get = vi.spyOn(https, "get").mockImplementation((_url, _options, onResponse) => {
      onResponse(response);
      return new EventEmitter();
    });
    return { get, response };
  }

  test("recusa DNS com endereço privado e repassa somente resultados públicos ao socket", () => {
    const callback = vi.fn();
    const lookup = vi.spyOn(dns, "lookup");
    const publicIp = { address: "8.8.8.8", family: 4 };
    lookup.mockImplementationOnce((_host, _options, done) =>
      done(null, [publicIp, { address: "::ffff:10.0.0.1", family: 6 }])
    );
    lookupPdfHost("files.example.com", { all: true }, callback);
    expect(callback).toHaveBeenCalledWith(expect.any(Error), "");
    lookup.mockImplementationOnce((_host, _options, done) => done(null, [publicIp]));
    lookupPdfHost("files.example.com", { all: true }, callback);
    expect(callback).toHaveBeenLastCalledWith(null, [publicIp]);
  });

  test("valida cada redirecionamento antes de fazer uma nova requisição", async () => {
    const { get } = mockDownload([], 302, { location: "http://files.example.com/redirect.pdf" });
    await expect(loadWorkspacePdf({ sourceUrl: "https://files.example.com/a.pdf" })).rejects.toThrow("https");
    expect(get).toHaveBeenCalledTimes(1);
    expect(get).toHaveBeenCalledWith(
      "https://files.example.com/a.pdf",
      expect.objectContaining({ lookup: lookupPdfHost }),
      expect.any(Function)
    );
  });

  test("interrompe stream maior que 32 MiB sem Content-Length", async () => {
    const chunk = new Uint8Array(MAX_MCP_PDF_SOURCE_BYTES / 32);
    const { response } = mockDownload(Array(40).fill(chunk));
    await expect(loadWorkspacePdf({ sourceUrl: "https://files.example.com/a.pdf" })).rejects.toThrow("32 MiB");
    expect(response.destroyed).toBe(true);
  });

  test("attachPdf baixa de sourceUrl https e anexa", async () => {
    const t = setup();
    const user = await withUser(t, {
      clerkId: "user_takeoff_url",
      roles: ["takeoff"],
    });
    const created = await user.mutation(api.takeoffWorkspaces.create, { name: "URL" });

    mockDownload([Buffer.from(await samplePdf(), "base64")]);

    const attached = await user.action(api.takeoffWorkspaces.attachPdf, {
      workspaceId: created.id,
      fileName: "sharepoint.pdf",
      sourceUrl: "https://contoso.sharepoint.com/sites/projetos/planta.pdf",
    });
    expect(attached.fileName).toBe("sharepoint.pdf");
    expect(attached.drawingCount).toBe(1);
  });
});
