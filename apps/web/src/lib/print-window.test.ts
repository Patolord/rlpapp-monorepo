import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { openPrintWindow } from "./print-window";

function fakeWindow() {
  const write = vi.fn();
  return {
    closed: false,
    close: vi.fn(),
    document: { open: vi.fn(), write, close: vi.fn() },
  };
}

afterEach(() => vi.unstubAllGlobals());

describe("openPrintWindow", () => {
  it("abre a janela ainda no clique e escreve o documento quando o renderizador chega", async () => {
    const printWindow = fakeWindow();
    const open = vi.fn(() => printWindow);
    vi.stubGlobal("window", { open });

    const opened = openPrintWindow((render) => `<main>${render(createElement("p", null, "TAG-1"))}</main>`);

    expect(opened).toBe(true);
    expect(open).toHaveBeenCalledOnce();
    await vi.waitFor(() => expect(printWindow.document.close).toHaveBeenCalledOnce());
    expect(printWindow.document.write).toHaveBeenCalledWith("<main><p>TAG-1</p></main>");
  });

  it("devolve false quando o navegador bloqueia a janela", () => {
    vi.stubGlobal("window", { open: () => null });
    expect(openPrintWindow(() => "")).toBe(false);
  });

  it("fecha a janela em branco se o documento não puder ser montado", async () => {
    const printWindow = fakeWindow();
    vi.stubGlobal("window", { open: () => printWindow });
    vi.spyOn(console, "error").mockImplementation(() => {});

    openPrintWindow(() => {
      throw new Error("falhou");
    });

    await vi.waitFor(() => expect(printWindow.close).toHaveBeenCalledOnce());
  });
});
