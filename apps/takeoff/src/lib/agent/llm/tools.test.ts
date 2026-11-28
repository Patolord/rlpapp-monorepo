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
    expect(formatToolStartLabel("delete_items", { item_ids: ["i1"] })).toContain("Apagando itens");
    expect(formatToolStartLabel("delete_locations", { ids: ["l1"] })).toContain(
      "Apagando ambientes",
    );
    expect(formatToolStartLabel("delete_markings", { ids: ["m1"] })).toContain(
      "Apagando marcações",
    );
    expect(formatToolFinishSummary("add_markings", { shapes: [{}, {}] }, { content: [] })).toBe(
      "2 marcações sugeridas",
    );
    expect(
      formatToolFinishSummary(
        "delete_items",
        { item_ids: ["i1", "i2"] },
        {
          content: [{ type: "text", text: JSON.stringify({ removed: [{ id: "i1", name: "A" }] }) }],
        },
      ),
    ).toBe("1 item apagado");
    expect(
      formatToolFinishSummary(
        "delete_locations",
        { ids: ["l1", "l2"] },
        {
          content: [
            {
              type: "text",
              text: JSON.stringify({
                removed_locations: [
                  { id: "l1", name: "Sala" },
                  { id: "l2", name: "Hall" },
                ],
                removed_regions: ["z1", "z2"],
              }),
            },
          ],
        },
      ),
    ).toBe("2 ambientes apagados");
    expect(
      formatToolFinishSummary(
        "delete_markings",
        { ids: ["m1"] },
        { content: [{ type: "text", text: JSON.stringify({ removed: ["m1", "m2"] }) }] },
      ),
    ).toBe("2 marcações apagadas");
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
});
