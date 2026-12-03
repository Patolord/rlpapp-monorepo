import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Box } from "../lib/geom";
import { type AiInventoryEntry, emptyProject } from "../lib/types";

const mocks = vi.hoisted(() => ({ switchDrawing: vi.fn() }));

vi.mock("../lib/files", () => ({ switchDrawing: mocks.switchDrawing }));

import { useDoc } from "../lib/session";
import { useStore } from "../store";
import { type ViewerApi, viewerApi } from "../viewerApi";
import { hasInventoryOrigin, showInventoryOrigin } from "./AiInventoryFocus";

const PAGES = [
  { w: 1000, h: 800 },
  { w: 1200, h: 900 },
];
const PDF: Record<string, string> = { d1: "cloud://a", d2: "cloud://b" };

/** The viewer showing a drawing's PDF, as a finished switch leaves it. */
function show(drawingId: string) {
  useStore.getState().setActiveDrawing(drawingId);
  useDoc.setState({ path: PDF[drawingId], numPages: PAGES.length, sizes: PAGES });
}

const entry = (origin?: AiInventoryEntry["origin"]): AiInventoryEntry => ({
  id: "e1",
  source: "Quadro: grelha 400x400 (x2)",
  ...(origin ? { origin } : {}),
});

describe("showing where an inventory entry was read", () => {
  let focused: Box[];

  beforeEach(() => {
    vi.clearAllMocks();
    focused = [];
    viewerApi.current = { focusBox: (box: Box) => focused.push(box) } as unknown as ViewerApi;
    useStore.getState().resetProject({
      ...emptyProject(),
      drawings: [
        { id: "d1", path: PDF.d1, name: "planta.pdf", pages: [] },
        { id: "d2", path: PDF.d2, name: "corte.pdf", pages: [] },
      ],
      activeDrawingId: "d1",
    });
    show("d1");
    useStore.getState().setStatus(null);
    mocks.switchDrawing.mockImplementation(async (id: string) => show(id));
  });

  it("frames the region on the page of the drawing in view, with some paper around it", async () => {
    const origin = { drawingId: "d1", page: 1, region: { x: 700, y: 40, w: 250, h: 120 } };
    expect(await showInventoryOrigin(entry(origin))).toBe(true);
    expect(mocks.switchDrawing).not.toHaveBeenCalled();
    expect(useStore.getState().page).toBe(1);
    expect(focused).toEqual([{ minX: 676, minY: 16, maxX: 974, maxY: 184 }]);
  });

  it("opens another drawing first", async () => {
    const origin = { drawingId: "d2", page: 0, region: { x: 100, y: 100, w: 50, h: 50 } };
    expect(await showInventoryOrigin(entry(origin))).toBe(true);
    expect(mocks.switchDrawing).toHaveBeenCalledExactlyOnceWith("d2");
    expect(useStore.getState().project.activeDrawingId).toBe("d2");
    expect(useStore.getState().page).toBe(0);
    expect(focused).toHaveLength(1);
  });

  it("shows the whole page when the entry has no region", async () => {
    expect(await showInventoryOrigin(entry({ drawingId: "d1", page: 1 }))).toBe(true);
    expect(useStore.getState().page).toBe(1);
    expect(focused).toEqual([{ minX: 0, minY: 0, maxX: 1200, maxY: 900 }]);
  });

  it("says so when the entry has no origin, or its drawing left the takeoff", async () => {
    expect(hasInventoryOrigin(useStore.getState().project, entry())).toBe(false);
    expect(await showInventoryOrigin(entry())).toBe(false);
    expect(useStore.getState().status).toBe("A IA não registrou onde leu este item");

    const gone = entry({ drawingId: "d9", page: 0 });
    expect(hasInventoryOrigin(useStore.getState().project, gone)).toBe(false);
    expect(await showInventoryOrigin(gone)).toBe(false);
    expect(useStore.getState().status).toBe(
      "A planta onde este item foi lido saiu do levantamento",
    );
    expect(mocks.switchDrawing).not.toHaveBeenCalled();
    expect(focused).toEqual([]);
    expect(
      hasInventoryOrigin(useStore.getState().project, entry({ drawingId: "d2", page: 0 })),
    ).toBe(true);
  });

  it("stays where it is when the drawing's PDF does not open", async () => {
    // the user cancelled the dialog that asks for a missing PDF
    mocks.switchDrawing.mockResolvedValue(undefined);
    expect(await showInventoryOrigin(entry({ drawingId: "d2", page: 1 }))).toBe(false);
    expect(useStore.getState().status).toBe(
      "Não foi possível abrir a planta onde este item foi lido",
    );
    expect(useStore.getState().page).toBe(0);
    expect(focused).toEqual([]);
  });

  it("does not go to a page the PDF no longer has", async () => {
    expect(await showInventoryOrigin(entry({ drawingId: "d1", page: 5 }))).toBe(false);
    expect(useStore.getState().status).toBe(
      "A planta não tem mais a página 6, onde este item foi lido",
    );
    expect(useStore.getState().page).toBe(0);
    expect(focused).toEqual([]);
  });
});
