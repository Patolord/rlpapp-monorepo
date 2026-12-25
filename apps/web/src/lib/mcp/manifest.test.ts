import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, test } from "vitest";

import { TOOLS } from "./manifest";
import { stripServiceOrderForMcp } from "./manifest/manutencao";
import { BUILT_IN_TOOL_NAMES } from "./tools";

/**
 * O manifesto aponta para funções do backend pelo nome. O catálogo gerado
 * (packages/backend/convex/mcp/catalog.generated.ts) é a lista autoritativa
 * de funções públicas, então toda entrada do manifesto precisa existir lá.
 */
function publicFunctionPaths(): Set<string> {
  const file = resolve(
    import.meta.dirname,
    "../../../../../packages/backend/convex/mcp/catalog.generated.ts"
  );
  const source = readFileSync(file, "utf8");
  const section = source.slice(source.indexOf("export const ACCESS_HINTS"));
  return new Set([...section.matchAll(/^\s+"([\w/]+:\w+)":/gm)].map((m) => m[1]!));
}

describe("manifesto de ferramentas", () => {
  test("toda ferramenta aponta para uma função pública existente", () => {
    const paths = publicFunctionPaths();
    expect(paths.size).toBeGreaterThan(100);
    const missing = TOOLS.filter((tool) => !paths.has(tool.function)).map(
      (tool) => `${tool.name} → ${tool.function}`
    );
    expect(missing).toEqual([]);
  });

  test("nomes são únicos, válidos e não colidem com as ferramentas embutidas", () => {
    const names = TOOLS.map((tool) => tool.name);
    expect(new Set(names).size).toBe(names.length);
    for (const name of names) {
      expect(name).toMatch(/^[a-zA-Z0-9_-]{1,64}$/);
      expect(BUILT_IN_TOOL_NAMES.has(name)).toBe(false);
    }
    const functions = TOOLS.map((tool) => tool.function);
    expect(new Set(functions).size).toBe(functions.length);
  });

  test("nenhuma ferramenta expõe tokens de QR code ou uploads", () => {
    const forbidden =
      /^qrCodes:(getByToken|getFullContext|getBatchTokens|list|listWithEquipment|listByBatch|search|listByProject|listRegisteredForProject|listAvailableBatches)$|generateUploadUrl|generatePdfUploadUrl|registerPdf|getFileUrl/;
    expect(TOOLS.filter((tool) => forbidden.test(tool.function))).toEqual([]);
  });

  test("a OS chega ao agente sem ids de storage nem traço de assinatura", () => {
    const order = {
      number: 12,
      answers: [{ questionId: "q1", photoIds: ["storage1", "storage2"] }],
      photos: [{ _id: "storage1", url: "https://x/1" }],
      equipmentChecks: [{ photos: [{ _id: "storage3", url: "https://x/3" }] }],
      technicianSignature: { path: "M0 0", width: 1, height: 1, name: "Técnico" },
      customerSignature: null,
    };
    expect(stripServiceOrderForMcp(order)).toEqual({
      number: 12,
      answers: [{ questionId: "q1", photoCount: 2 }],
      photos: ["https://x/1"],
      equipmentChecks: [{ photos: ["https://x/3"] }],
      technicianSignature: { signed: true, name: "Técnico" },
      customerSignature: null,
    });
  });

  test("Takeoff Web tem ferramentas próprias, distintas de takeoffs de compras", () => {
    const names = TOOLS.map((tool) => tool.name);
    expect(names).toEqual(
      expect.arrayContaining([
        "list_takeoff_workspaces",
        "get_takeoff_workspace",
        "create_takeoff_workspace",
        "update_takeoff_workspace",
        "archive_takeoff_workspace",
        "restore_takeoff_workspace",
        "attach_takeoff_workspace_pdf",
        "submit_takeoff_quantities",
        "get_takeoff_budget",
        "export_takeoff_xlsx",
        "list_takeoffs",
        "create_takeoff",
      ])
    );
    const web = TOOLS.filter((tool) => tool.function.startsWith("takeoffWorkspaces:"));
    expect(web.map((tool) => tool.function).sort()).toEqual([
      "takeoffWorkspaces:archive",
      "takeoffWorkspaces:attachPdf",
      "takeoffWorkspaces:create",
      "takeoffWorkspaces:exportXlsx",
      "takeoffWorkspaces:get",
      "takeoffWorkspaces:getBudget",
      "takeoffWorkspaces:list",
      "takeoffWorkspaces:restore",
      "takeoffWorkspaces:submitQuantities",
      "takeoffWorkspaces:update",
    ]);
    expect(web.some((tool) => tool.function.includes("generateUploadUrl"))).toBe(false);
  });
});
