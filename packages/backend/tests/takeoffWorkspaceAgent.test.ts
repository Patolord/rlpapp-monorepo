import ExcelJS from "exceljs";
import { PDFDocument } from "pdf-lib";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { READ_ONLY_AGENT_TOKEN_MESSAGE } from "../convex/lib/agentTokens";
import { TAKEOFF_XLSX_TTL_MS } from "../convex/model/procurement/takeoffWorkspaceAgent";
import { setup, withUser } from "./helpers";

beforeEach(() => {
  // o ExcelJS espera timers de verdade; o relógio falso segue andando sozinho
  vi.useFakeTimers({ shouldAdvanceTime: true });
});
afterEach(() => {
  vi.useRealTimers();
});

/** Pontos por metro em 1:50. */
const PPM = 72 / 0.0254 / 50;

async function workspaceWithDrawing() {
  const t = setup();
  const user = await withUser(t, { clerkId: "user_agent_1", name: "Ana Orçamentista", roles: ["takeoff"] });
  const { id: workspaceId } = await user.mutation(api.takeoffWorkspaces.create, {
    name: "Residencial Aurora",
    client: "Construtora Horizonte",
    site: "Residencial Aurora",
  });
  const pdf = await PDFDocument.create();
  pdf.addPage();
  await user.action(api.takeoffWorkspaces.attachPdf, {
    workspaceId,
    fileName: "tipo.pdf",
    contentBase64: await pdf.saveAsBase64(),
  });
  const materialId = await t.run(async (ctx) => {
    return await ctx.db.insert("materials", {
      name: 'Tubo de cobre 1/4"',
      unit: "m",
      category: "Tubulações",
      active: true,
      status: "active",
      laborPriceCents: 1000,
      createdAt: Date.now(),
    });
  });
  return { t, user, workspaceId, materialId };
}

const copper = (workspaceId: Id<"takeoffWorkspaces">, materialId: string) => ({
  workspaceId,
  scales: [{ drawing: "tipo.pdf", page: 1, ratio: 50 }],
  lines: [
    {
      materialId,
      discipline: "Infra AC",
      marks: [
        {
          drawing: "tipo.pdf",
          page: 1,
          points: [
            [50, 50],
            [50 + 8 * PPM, 50],
          ],
          room: "Pavimento tipo",
          repeat: 10,
        },
      ],
    },
  ],
});

describe("takeoffWorkspaces para um agente de fora", () => {
  test("envia quantidades, lê o orçamento e baixa o Excel", async () => {
    const { t, user, workspaceId, materialId } = await workspaceWithDrawing();
    const sent = await user.action(api.takeoffWorkspaces.submitQuantities, {
      ...copper(workspaceId, materialId),
      questions: [{ text: "A cobertura entra no escopo?" }],
    });
    expect(sent.lines[0]).toMatchObject({
      name: 'Tubo de cobre 1/4"',
      fromCatalog: true,
      added: 1,
      quantity: 80,
      unit: "m",
      laborPrice: 10,
      total: 800,
    });

    const budget = await user.action(api.takeoffWorkspaces.getBudget, { workspaceId });
    expect(budget.revision).toBe(sent.revision);
    expect(budget.drawings[0]?.scales).toEqual(["1:50"]);
    expect(budget.tabs[0]).toMatchObject({ name: "Infra AC", labor: 800, extras: 39.99, bdi: 1.42 });
    expect(budget.tabs[0]?.sections[0]?.name).toBe("Pavimento tipo");
    expect(budget.openDecisions.map((d) => d.kind)).toEqual(["question", "no_material_price", "unreviewed"]);
    expect(JSON.stringify(budget)).not.toContain("cloud://");
    expect((await user.query(api.takeoffWorkspaces.get, { id: workspaceId })).itemCount).toBe(1);

    const storedIds = async () =>
      await t.run(async (ctx) => (await ctx.db.system.query("_storage").collect()).map((r) => r._id));
    const before = await storedIds();
    const file = await user.action(api.takeoffWorkspaces.exportXlsx, { workspaceId });
    expect(file.fileName).toBe("Planilha Orçamentária - Residencial Aurora - Infra AC.xlsx");
    expect(file.proposal).toBe(budget.proposal);
    const [xlsxId] = (await storedIds()).filter((id) => !before.includes(id));
    const stored = await t.run(async (ctx) => {
      const blob = xlsxId ? await ctx.storage.get(xlsxId) : null;
      return blob ? await blob.arrayBuffer() : null;
    });
    expect(stored).not.toBeNull();
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(stored as ArrayBuffer);
    expect(book.worksheets.map((w) => w.name)).toEqual(["Resumo", "Infra AC"]);
    // sem orçamentista para copiar os totais, o Resumo os busca na aba
    expect(book.getWorksheet("Resumo")?.getCell("F12").formula).toMatch(/^'Infra AC'!I\d+$/);

    // o link vale uma hora: depois o arquivo sai do armazenamento
    vi.advanceTimersByTime(TAKEOFF_XLSX_TTL_MS + 1);
    await t.finishInProgressScheduledFunctions();
    expect(await storedIds()).toEqual(before);
  });

  test("o material unido a outro vira o que ficou", async () => {
    const { t, user, workspaceId, materialId } = await workspaceWithDrawing();
    const old = await t.run(
      async (ctx) =>
        await ctx.db.insert("materials", {
          name: "Cobre 1/4",
          unit: "m",
          active: false,
          status: "archived",
          mergedIntoId: materialId,
          createdAt: Date.now(),
        })
    );
    const sent = await user.action(api.takeoffWorkspaces.submitQuantities, copper(workspaceId, old));
    expect(sent.lines[0]?.name).toBe('Tubo de cobre 1/4"');
  });

  test("um envio com erro não muda nada e diz o que corrigir", async () => {
    const { user, workspaceId, materialId } = await workspaceWithDrawing();
    const before = await user.query(api.takeoffWorkspaces.get, { id: workspaceId });
    const bad = copper(workspaceId, materialId);
    await expect(
      user.action(api.takeoffWorkspaces.submitQuantities, {
        ...bad,
        scales: [{ drawing: "cobertura.pdf", page: 1, ratio: 50 }],
      })
    ).rejects.toThrow("cobertura.pdf");
    const after = await user.query(api.takeoffWorkspaces.get, { id: workspaceId });
    expect(after.revision).toBe(before.revision);
    expect(after.projectStorageId).toBe(before.projectStorageId);
  });

  test("exige takeoff.use, e token somente-leitura lê mas não envia", async () => {
    const { t, user, workspaceId, materialId } = await workspaceWithDrawing();
    await user.action(api.takeoffWorkspaces.submitQuantities, copper(workspaceId, materialId));
    const client = await withUser(t, { clerkId: "user_client_9", roles: ["client"] });
    await expect(client.action(api.takeoffWorkspaces.getBudget, { workspaceId })).rejects.toThrow();
    await expect(client.action(api.takeoffWorkspaces.exportXlsx, { workspaceId })).rejects.toThrow();
    await expect(
      client.action(api.takeoffWorkspaces.submitQuantities, copper(workspaceId, materialId))
    ).rejects.toThrow();

    const token = await user.action(api.agentTokens.create, { name: "Leitura", permission: "read_only" });
    const asAgent = t.withIdentity({
      subject: "user_agent_1",
      "agent_token.id": token.id,
      "agent_token.permission": "read_only",
    });
    await expect(
      asAgent.action(api.takeoffWorkspaces.submitQuantities, copper(workspaceId, materialId))
    ).rejects.toThrow(READ_ONLY_AGENT_TOKEN_MESSAGE);
    expect((await asAgent.action(api.takeoffWorkspaces.getBudget, { workspaceId })).tabs).toHaveLength(1);
  });

  test("recusa aba que o orçamento não tem", async () => {
    const { user, workspaceId, materialId } = await workspaceWithDrawing();
    await user.action(api.takeoffWorkspaces.submitQuantities, copper(workspaceId, materialId));
    await expect(
      user.action(api.takeoffWorkspaces.exportXlsx, { workspaceId, disciplines: ["Detecção"] })
    ).rejects.toThrow("Infra AC");
  });
});
