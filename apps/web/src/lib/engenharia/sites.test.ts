import { describe, expect, test } from "vitest";

import { parseSiteView, pickedSite } from "./sites";

describe("pickedSite", () => {
  const [matriz, filial] = [{ _id: "matriz" }, { _id: "filial" }];

  test("o único local do cliente já vem escolhido", () => {
    expect(pickedSite([matriz], null, true)).toBe(matriz);
    expect(pickedSite([matriz], null, false)).toBeNull();
  });

  test("com mais de um, alguém precisa dizer qual", () => {
    expect(pickedSite([matriz, filial], null, true)).toBeNull();
    expect(pickedSite([matriz, filial], "filial", true)).toBe(filial);
  });

  test("a escolha feita para outro cliente não vale", () => {
    expect(pickedSite([matriz, filial], "de-outro-cliente", true)).toBeNull();
    expect(pickedSite(undefined, "matriz", true)).toBeNull();
  });
});

test("a aba desconhecida não abre nada", () => {
  expect(parseSiteView("obras")).toBe("obras");
  expect(parseSiteView("qualquer")).toBeUndefined();
});
