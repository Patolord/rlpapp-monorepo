import { describe, expect, it, vi } from "vitest";
import { fakeApp } from "../testContext";
import { AGENT_TOOLS } from "../tools";
import {
  buildAiSdkTools,
  formatToolFinishSummary,
  formatToolStartLabel,
  toolResultToModelOutput,
} from "./tools";

describe("AI SDK tool adapter", () => {
  it("wraps every AGENT_TOOLS entry with execute and toModelOutput", () => {
    const app = fakeApp();
    const tools = buildAiSdkTools(app.ctx);
    expect(Object.keys(tools).sort()).toEqual(AGENT_TOOLS.map((t) => t.name).sort());
  });

  it("maps text, error, and image tool results to AI SDK v7 outputs", () => {
    expect(
      toolResultToModelOutput({
        content: [{ type: "text", text: "ok" }],
      }),
    ).toEqual({ type: "text", value: "ok" });

    expect(
      toolResultToModelOutput({
        content: [{ type: "text", text: "falhou" }],
        isError: true,
      }),
    ).toEqual({ type: "error-text", value: "falhou" });

    expect(
      toolResultToModelOutput({
        content: [
          { type: "image", data: "QUJD", mimeType: "image/webp" },
          { type: "text", text: "página 1" },
        ],
      }),
    ).toEqual({
      type: "content",
      value: [
        {
          type: "file",
          mediaType: "image/webp",
          data: { type: "data", data: "QUJD" },
        },
        { type: "text", text: "página 1" },
      ],
    });
  });

  it("emits Portuguese activity hooks and converts thrown ToolError into isError result", async () => {
    const app = fakeApp();
    const onToolStart = vi.fn();
    const onToolFinish = vi.fn();
    const tools = buildAiSdkTools(app.ctx, { onToolStart, onToolFinish });

    const getTakeoff = tools.get_takeoff;
    expect(getTakeoff.execute).toBeDefined();
    const res = await getTakeoff.execute?.(
      {},
      { toolCallId: "tc1", messages: [], abortSignal: new AbortController().signal, context: {} },
    );
    expect(res).toMatchObject({ content: expect.any(Array) });
    expect(onToolStart).toHaveBeenCalledWith(
      expect.objectContaining({ toolName: "get_takeoff", label: "Lendo o estado do takeoff…" }),
    );
    expect(onToolFinish).toHaveBeenCalledWith(
      expect.objectContaining({
        toolName: "get_takeoff",
        isError: false,
        summary: "Resumo do takeoff lido",
      }),
    );

    // Calling set_scale with invalid inputs throws ToolError -> captured as isError result
    const setScale = tools.set_scale;
    const errRes = await setScale.execute?.(
      { page: 99, ratio: 0 },
      { toolCallId: "tc2", messages: [], abortSignal: new AbortController().signal, context: {} },
    );
    expect(errRes).toMatchObject({ isError: true });
    expect(onToolFinish).toHaveBeenLastCalledWith(
      expect.objectContaining({ toolName: "set_scale", isError: true }),
    );
  });

  it("formats helpful labels for common tools", () => {
    expect(formatToolStartLabel("view_page", { page: 2 })).toContain("página 2");
    expect(formatToolStartLabel("search_catalog", { query: "duto" })).toContain("duto");
    expect(formatToolStartLabel("delete_items", { item_ids: ["i1"] })).toContain(
      "exclusão de itens",
    );
    expect(formatToolStartLabel("delete_locations", { ids: ["l1"] })).toContain(
      "exclusão de ambientes",
    );
    expect(formatToolStartLabel("delete_markings", { ids: ["m1"] })).toContain(
      "exclusão de marcações",
    );
    expect(formatToolStartLabel("delete_system", { system: "Exaustão" })).toContain("Exaustão");
    expect(formatToolStartLabel("update_markings", { ids: ["m1"] })).toContain("marcações");
    expect(formatToolStartLabel("update_location", { name: "Sala" })).toContain("Sala");
    expect(formatToolStartLabel("update_item", { name: "Grelha" })).toContain("Grelha");
    expect(formatToolStartLabel("update_system", { system: "AC" })).toContain("AC");
    expect(formatToolFinishSummary("add_markings", { shapes: [{}, {}] }, { content: [] })).toBe(
      "2 marcações sugeridas",
    );
    expect(
      formatToolFinishSummary(
        "delete_items",
        { item_ids: ["i1", "i2"] },
        {
          content: [
            {
              type: "text",
              text: JSON.stringify({
                status: "pending_approval",
                pending_items: [{ id: "i1", name: "A" }],
              }),
            },
          ],
        },
      ),
    ).toBe("1 item proposto para exclusão");
    expect(
      formatToolFinishSummary(
        "delete_locations",
        { ids: ["l1", "l2"] },
        {
          content: [
            {
              type: "text",
              text: JSON.stringify({
                status: "pending_approval",
                pending_locations: [
                  { id: "l1", name: "Sala" },
                  { id: "l2", name: "Hall" },
                ],
                pending_regions: ["z1", "z2"],
              }),
            },
          ],
        },
      ),
    ).toBe("2 ambientes propostos para exclusão");
    expect(
      formatToolFinishSummary(
        "delete_markings",
        { ids: ["m1"] },
        {
          content: [
            {
              type: "text",
              text: JSON.stringify({ status: "pending_approval", pending_markings: ["m1", "m2"] }),
            },
          ],
        },
      ),
    ).toBe("2 marcações propostas para exclusão");
    expect(
      formatToolFinishSummary(
        "delete_system",
        { system: "Exaustão" },
        {
          content: [{ type: "text", text: JSON.stringify({ system: "Exaustão" }) }],
        },
      ),
    ).toBe('Exclusão do sistema "Exaustão" proposta');
    expect(
      formatToolFinishSummary(
        "update_markings",
        { ids: ["m1", "m2"] },
        {
          content: [
            {
              type: "text",
              text: JSON.stringify({ status: "pending_approval", pending_markings: ["m1", "m2"] }),
            },
          ],
        },
      ),
    ).toBe("2 marcações propostas para alteração");
    expect(formatToolStartLabel("create_duct_network", { name: "Exaustão" })).toContain("Exaustão");
    expect(formatToolStartLabel("add_vrf_runs", {})).toContain("VRF");
    expect(
      formatToolFinishSummary(
        "add_duct_runs",
        {},
        { content: [{ type: "text", text: JSON.stringify({ created: 3 }) }] },
      ),
    ).toBe("3 trechos de duto sugeridos");
    expect(
      formatToolFinishSummary(
        "add_vrf_runs",
        {},
        { content: [{ type: "text", text: JSON.stringify({ created: 1 }) }] },
      ),
    ).toBe("1 trecho VRF sugerido");
  });

  it("names the steps of the pass as a workflow", () => {
    const result = (data: unknown) => ({
      content: [{ type: "text" as const, text: JSON.stringify(data) }],
    });
    expect(formatToolStartLabel("get_workflow", {})).toContain("passada");
    expect(formatToolStartLabel("update_inventory", {})).toContain("inventário");
    expect(formatToolStartLabel("request_plan_approval", {})).toContain("aprovação");
    expect(formatToolStartLabel("write_handoff", { phase: "reading" })).toBe(
      "Fechando a leitura das pranchas…",
    );
    expect(formatToolStartLabel("write_handoff", { phase: "marking" })).toContain("próxima fase");
    expect(
      formatToolFinishSummary("write_handoff", { phase: "reading" }, result({ saved: "reading" })),
    ).toBe("Leitura fechada");
    expect(
      formatToolFinishSummary(
        "write_handoff",
        { phase: "planning" },
        result({ saved: "planning" }),
      ),
    ).toBe("Nota para a próxima fase salva");
    expect(formatToolFinishSummary("update_inventory", {}, result({ total: 1 }))).toBe(
      "Inventário anotado (1 linha)",
    );
    expect(formatToolFinishSummary("update_inventory", {}, result({ total: 12 }))).toBe(
      "Inventário anotado (12 linhas)",
    );
    expect(
      formatToolFinishSummary("request_plan_approval", {}, result({ status: "awaiting_approval" })),
    ).toBe("Plano pronto: aguardando a sua aprovação");
    expect(
      formatToolFinishSummary("request_plan_approval", {}, result({ status: "approved" })),
    ).toBe("Plano aprovado automaticamente");
  });

  it("names the closing of the check, taken or refused", () => {
    const result = (data: unknown) => ({
      content: [{ type: "text" as const, text: JSON.stringify(data) }],
    });
    expect(formatToolStartLabel("finish_check", { report: "Relatório." })).toBe(
      "Fechando a conferência…",
    );
    expect(
      formatToolFinishSummary("finish_check", {}, result({ finished: true, justified: [] })),
    ).toBe("Conferência fechada");
    expect(
      formatToolFinishSummary(
        "finish_check",
        {},
        result({ finished: true, justified: [{ gap: "off_catalog:1" }] }),
      ),
    ).toBe("Conferência fechada com 1 pendência justificada");
    expect(
      formatToolFinishSummary(
        "finish_check",
        {},
        result({ finished: true, justified: [{ gap: "a" }, { gap: "b" }] }),
      ),
    ).toBe("Conferência fechada com 2 pendências justificadas");
    // a refusal is in English, for the model: the user reads what it means
    expect(
      formatToolFinishSummary(
        "finish_check",
        {},
        {
          content: [{ type: "text", text: "The check cannot be closed yet." }],
          isError: true,
        },
      ),
    ).toBe("Conferência ainda aberta: há pendências a resolver");
  });
});
