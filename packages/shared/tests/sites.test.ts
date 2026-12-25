import { expect, test } from "vitest";
import { distinctSiteName, visitTitle } from "../src/manutencao/sites";

test("o nome do local só aparece quando difere do cliente", () => {
  expect(visitTitle({ customerName: "Rede Aurora", siteName: "Loja 3" })).toBe("Rede Aurora · Loja 3");
  expect(visitTitle({ customerName: "Condomínio Jatobá", siteName: "condominio jatoba " })).toBe("Condomínio Jatobá");
  expect(distinctSiteName({ customerName: "Rede Aurora", siteName: null })).toBeNull();
});
