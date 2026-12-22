import { describe, expect, test } from "vitest";

import { pickCurrentObra } from "./current-obra";
import { fieldAreas, resolveFieldArea } from "./field-area";

const attendsOrders = { permissions: ["ordens.campo"] as const };
const siteOnly = { permissions: [] };

describe("área do técnico", () => {
  test("quem atende ordens de serviço entra em Manutenção e também tem Obra", () => {
    expect(fieldAreas(attendsOrders)).toEqual(["manutencao", "obra"]);
    expect(resolveFieldArea(attendsOrders, null)).toBe("manutencao");
    expect(resolveFieldArea(attendsOrders, "obra")).toBe("obra");
  });

  test("os demais só têm Obra, mesmo com Manutenção guardada no aparelho", () => {
    expect(fieldAreas(siteOnly)).toEqual(["obra"]);
    expect(resolveFieldArea(siteOnly, "manutencao")).toBe("obra");
  });
});

describe("obra atual", () => {
  const obras = [{ _id: "a" }, { _id: "b" }];

  test("é a última aberta, enquanto estiver na lista", () => {
    expect(pickCurrentObra(obras, "b")).toBe(obras[1]);
    expect(pickCurrentObra(obras, "saiu")).toBeNull();
  });

  test("é a única da lista, sem precisar escolher", () => {
    expect(pickCurrentObra([obras[0]], null)).toBe(obras[0]);
    expect(pickCurrentObra([], "a")).toBeNull();
  });
});
