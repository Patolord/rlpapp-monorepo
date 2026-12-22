import { getScreen, type ScreenKey } from "@rlpapp/shared/auth/screens";
import { describe, expect, test } from "vitest";

import { openingFor, type Person } from "./screen-people";

function person(input: Partial<Person>): Person {
  return {
    _id: "1",
    name: "Pessoa",
    roles: [],
    permissionGrants: [],
    permissionDenials: [],
    ...input,
  };
}

function opening(subject: Person, key: ScreenKey) {
  return openingFor(subject, { ...getScreen(key), key });
}

describe("openingFor", () => {
  test("diz o acesso que dá a tela", () => {
    expect(opening(person({ roles: ["engenharia", "compras"] }), "engenharia.contratos")).toEqual({
      platforms: ["web", "native"],
      reasons: ["Acesso Engenharia"],
    });
  });

  test("diz quando vem de ajuste individual, inclusive por pré-requisito", () => {
    const engineer = person({ roles: ["engenharia"], permissionGrants: ["rh.folha.read"] });
    expect(opening(engineer, "rh.folha")?.reasons).toEqual(["Ajuste individual"]);
    expect(opening(engineer, "rh.funcionarios")?.reasons).toEqual(["Ajuste individual"]);
    expect(opening(engineer, "rh.ponto")).toBeNull();
  });

  test("retirar a permissão tira a tela", () => {
    const engineer = person({ roles: ["engenharia"], permissionDenials: ["contratos.read"] });
    expect(opening(engineer, "engenharia.contratos")).toBeNull();
  });

  test("a mesma tela pode abrir só em uma plataforma", () => {
    expect(opening(person({ roles: ["engenharia"] }), "compras.materiais")?.platforms).toEqual([
      "native",
    ]);
  });

  test("tela de um público, sem permissão", () => {
    expect(opening(person({ roles: ["qr_operator"] }), "campo.obras")?.reasons).toEqual([
      "Técnicos de campo",
    ]);
  });
});
