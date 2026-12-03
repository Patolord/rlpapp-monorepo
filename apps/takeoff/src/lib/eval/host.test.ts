import { describe, expect, it } from "vitest";
import { fakeApp } from "../agent/testContext";
import { fakeDevTab } from "./fakeDevTab";
import { contextHost, devTabHost, resultJson } from "./host";
import { drawingPages, ReadingWatch } from "./readingWatch";

const SIZE = { w: 1000, h: 800 };

describe("the dev tab as the eval's host", () => {
  it("starts the pass the one way the tab offers, and leaves a pass that is there alone", async () => {
    const app = fakeApp();
    const tab = fakeDevTab(app);
    const host = devTabHost("http://localhost:1420/", tab.fetch);
    expect(() => host.project()).toThrow();

    await host.startPass();
    expect(tab.called).toEqual(["update_inventory"]);
    // exactly what the app's own `startPass` leaves: the plan gate holds, nothing is read yet
    expect(app.project().aiWorkflow).toEqual({ inventory: [] });
    expect(host.project().aiWorkflow).toEqual({ inventory: [] });

    await host.startPass();
    expect(tab.called).toEqual(["update_inventory"]);
  });

  it("reads the takeoff again from the tab, with what changed there since", async () => {
    const app = fakeApp();
    const host = devTabHost("http://localhost:1420", fakeDevTab(app).fetch);
    await host.startPass();

    app.ctx.commit((p) => ({ ...p, name: "Obra depois" }));
    expect(host.project().name).not.toBe("Obra depois");
    expect((await host.refresh()).name).toBe("Obra depois");
    expect(host.project().name).toBe("Obra depois");
  });

  it("offers a phase only its tools, and runs the eval's own calls in the tab", async () => {
    const app = fakeApp();
    const tab = fakeDevTab(app);
    const host = devTabHost("http://localhost:1420", tab.fetch);
    expect(Object.keys(host.tools(["view_page", "get_takeoff"])).sort()).toEqual([
      "get_takeoff",
      "view_page",
    ]);
    expect(Object.keys(host.tools()).length).toBeGreaterThan(20);

    const takeoff = resultJson(await host.call("get_takeoff"));
    expect(takeoff?.drawings).toHaveLength(1);
    // a call the tool refuses comes back as a failed result, not as a throw
    const refused = await host.call("add_markings", { item_id: "nao-existe", points: [] });
    expect(refused.isError).toBe(true);
    expect(resultJson(refused)).toBeNull();
    expect(tab.called).toEqual(["get_takeoff", "add_markings"]);
  });

  it("says why when the tab does not start the pass", async () => {
    const app = fakeApp();
    const tab = fakeDevTab(app);
    const down: typeof fetch = async (input, init) =>
      String(input).endsWith("/mcp")
        ? new Response("no tab connected", { status: 503 })
        : tab.fetch(input, init);
    await expect(devTabHost("http://localhost:1420", down).startPass()).rejects.toThrow(
      "Não foi possível iniciar a passada na aba do app: MCP HTTP 503: no tab connected",
    );
  });

  it("says how to open the app when the dev server does not answer", async () => {
    const off: typeof fetch = async () => {
      throw new TypeError("fetch failed");
    };
    await expect(devTabHost("http://localhost:1420/", off).refresh()).rejects.toThrow(
      "Não foi possível falar com o app em http://localhost:1420 (fetch failed): rode `pnpm -F takeoff dev`",
    );
  });
});

describe("a takeoff in memory as the eval's host", () => {
  it("approves the plan by itself and starts the pass as the app does", async () => {
    const app = fakeApp();
    const host = contextHost(app.ctx);
    await host.startPass();
    expect(host.project().aiWorkflow).toEqual({ inventory: [] });
    expect(await host.refresh()).toBe(app.project());

    const refused = await host.call("add_markings", { item_id: "nao-existe", points: [] });
    expect(refused.isError).toBe(true);
    await expect(host.call("no_such_tool")).rejects.toThrow("no tool no_such_tool");
  });
});

describe("what the eval sees of the reading", () => {
  it("rebuilds how much of each page was read from what the tools answered", async () => {
    const app = fakeApp({ doc: { sizes: [SIZE, SIZE, SIZE] } });
    const host = devTabHost("http://localhost:1420", fakeDevTab(app).fetch);
    await host.refresh();
    const pages = await drawingPages(host);
    expect(pages).toEqual([
      { drawingId: "d1", drawing: "planta.pdf", page: 0, size: SIZE },
      { drawingId: "d1", drawing: "planta.pdf", page: 1, size: SIZE },
      { drawingId: "d1", drawing: "planta.pdf", page: 2, size: SIZE },
    ]);
    const watch = new ReadingWatch(pages, () => host.project().activeDrawingId);
    const view = async (input: Record<string, unknown>) =>
      watch.observe({ name: "view_page", input, result: await host.call("view_page", input) });

    // page 1 whole at 2 px per point; page 2 as an overview (too coarse to read), then half
    // of it up close; page 3 never, and a view that failed says nothing
    await view({ page: 1, max_px: 2000 });
    await view({ page: 2 });
    await view({ page: 2, region: { x: 0, y: 0, w: 500, h: 800 }, max_px: 2000 });
    watch.observe({ name: "view_page", input: { page: 3 }, error: "boom" });

    const seen = (page: number) => app.ctx.seen.coverage("d1", page, SIZE).seen;
    const read = watch.pages();
    expect(read.map((p) => [p.drawing, p.page])).toEqual([
      ["planta.pdf", 1],
      ["planta.pdf", 2],
      ["planta.pdf", 3],
    ]);
    // the same the app's own log holds, which is what write_handoff checks
    expect(read.map((p) => p.seen)).toEqual([seen(0), seen(1), seen(2)]);
    expect(read[0].seen).toBe(1);
    expect(read[1].seen).toBeGreaterThan(0.3);
    expect(read[1].seen).toBeLessThan(0.8);
    expect(read[2].seen).toBe(0);
    expect(read.some((p) => p.outOfScope)).toBe(false);
  });

  it("takes the pages left out from the handoff that was accepted", () => {
    const pages = [0, 1, 2].map((page) => ({
      drawingId: "d1",
      drawing: "planta.pdf",
      page,
      size: SIZE,
    }));
    const watch = new ReadingWatch(pages, () => "d1");
    const accepted = { content: [{ type: "text" as const, text: '{"saved":"reading"}' }] };
    const handoff = (out_of_scope: unknown, phase = "reading") => ({
      name: "write_handoff",
      input: { phase, text: "Carimbo: 1:50.", out_of_scope },
    });

    // refused: nothing is left out yet
    watch.observe({
      ...handoff([{ page: 1, reason: "capa" }]),
      error: "The reading is not finished",
    });
    expect(watch.pages().some((p) => p.outOfScope)).toBe(false);

    watch.observe({
      ...handoff([
        { page: 3, reason: "folha de elétrica" },
        { drawing: "d1", page: 2, reason: "capa" },
      ]),
      result: accepted,
    });
    expect(watch.pages().map((p) => p.outOfScope ?? false)).toEqual([false, true, true]);

    // the note of another phase says nothing about the reading
    watch.observe({ ...handoff(undefined, "planning"), result: accepted });
    expect(watch.pages().map((p) => p.outOfScope ?? false)).toEqual([false, true, true]);
    // the reading closed again, leaving only one page out
    watch.observe({ ...handoff([{ page: 3, reason: "folha de elétrica" }]), result: accepted });
    expect(watch.pages().map((p) => p.outOfScope ?? false)).toEqual([false, false, true]);
  });
});
