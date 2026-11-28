import { describe, expect, test } from "vitest";
import { api } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { setup, withUser } from "./helpers";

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
});
