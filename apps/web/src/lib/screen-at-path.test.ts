import { expect, test } from "vitest";

import { screenAtPath } from "./screen-at-path";

test("a rota mais específica responde pelo endereço", () => {
  expect(screenAtPath("/compras")?.key).toBe("compras.painel");
  expect(screenAtPath("/compras/ordens/")?.key).toBe("compras.ordens");
  expect(screenAtPath("/compras/historico/abc")?.key).toBe("compras.materiais");
  expect(screenAtPath("/engenharia/obras/torre-sul/medicoes")?.key).toBe("obra.medicoes");
  expect(screenAtPath("/engenharia/ordens-servico/formularios")?.key).toBe(
    "engenharia.formularios"
  );
  expect(screenAtPath("/nao-existe")).toBeNull();
});
