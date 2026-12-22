import {
  getPermissions,
  isStaff,
  resolveHomeArea,
  type Permission,
  type Role,
} from "@rlpapp/shared/auth/permissions";
import type { ScreenUser } from "@rlpapp/shared/auth/screens";
import { describe, expect, test } from "vitest";

import { areaPath, mainTabs, opensScreen, otherAreas } from "./screen-access";

function user(
  roles: Role[],
  permissionGrants: Permission[] = [],
  permissionDenials: Permission[] = []
): ScreenUser {
  const subject = { roles, permissionGrants, permissionDenials };
  return {
    roles,
    permissions: getPermissions(subject),
    isStaff: isStaff(subject),
    homeArea: resolveHomeArea(subject),
  };
}

describe("abas principais", () => {
  test("cada perfil mantém as abas de sempre", () => {
    expect(mainTabs(user(["director"]), "diretoria")).toEqual(["index", "obras", "areas", "ponto", "mais"]);
    expect(mainTabs(user(["engenharia"]), "engenharia")).toEqual(["index", "obras", "engenharia", "ponto", "mais"]);
    expect(mainTabs(user(["compras"]), "compras")).toEqual(["index", "obras", "compras", "ponto", "mais"]);
    expect(mainTabs(user(["estoque"]), "estoque")).toEqual(["index", "obras", "estoque", "ponto", "mais"]);
    expect(mainTabs(user(["rh"]), "rh")).toEqual(["index", "rh", "ponto", "mais"]);
  });

  test("a aba some quando a pessoa não abre nada nela", () => {
    // Só o App Takeoff: cai no perfil Engenharia, sem ler obras nem estoque.
    expect(mainTabs(user(["takeoff"]), "engenharia")).toEqual(["index", "ponto", "mais"]);
    expect(mainTabs(user(["engenharia"], [], ["obras.read", "estoque.read"]), "engenharia")).toEqual([
      "index",
      "engenharia",
      "ponto",
      "mais",
    ]);
  });
});

describe("outros acessos", () => {
  test("engenheiro com RH liberado abre o RH pelo Mais", () => {
    const engineer = user(["engenharia"], ["rh.folha.read"]);
    expect(otherAreas(engineer, "engenharia")).toEqual(["compras", "estoque", "rh"]);
    expect(areaPath(engineer, "rh")).toBe("/(tabs)/rh");
    expect(opensScreen(engineer, "rh.folha")).toBe(true);
    expect(opensScreen(engineer, "rh.ponto")).toBe(false);
  });

  test("Equipamentos é só da equipe interna, mesmo com obras liberadas ao técnico", () => {
    expect(opensScreen(user(["engenharia"]), "engenharia.equipamentos")).toBe(true);
    const technician = user(["qr_operator"], ["medicoes.read"]);
    expect(opensScreen(technician, "engenharia.medicoes")).toBe(true);
    expect(opensScreen(technician, "engenharia.equipamentos")).toBe(false);
  });

  test("quem só consulta entra pelos materiais; sem o central, pelas movimentações", () => {
    const engineer = user(["engenharia"]);
    expect(areaPath(engineer, "compras")).toBe("/(tabs)/compras/materiais");
    expect(areaPath(engineer, "estoque")).toBe("/(tabs)/estoque/movimentacoes");
    expect(areaPath(user(["compras"]), "estoque")).toBe("/(tabs)/estoque");
  });

  test("compras + estoque: a segunda área fica no Mais", () => {
    expect(otherAreas(user(["compras", "estoque"]), "compras")).toEqual(["estoque"]);
  });

  test("a diretoria já tem a aba Áreas", () => {
    expect(otherAreas(user(["director"]), "diretoria")).toEqual([]);
  });

  test("técnico: nada por padrão; com medições, abre obras e engenharia", () => {
    expect(otherAreas(user(["qr_operator"]), "tecnico")).toEqual([]);
    const lead = user(["qr_operator"], ["medicoes.read"]);
    expect(otherAreas(lead, "tecnico")).toEqual(["obras", "engenharia"]);
    expect(mainTabs(lead, "tecnico")).toEqual(["index", "obras", "engenharia"]);
  });

  test("cliente não tem barra nem outros acessos", () => {
    expect(mainTabs(user(["client"]), "cliente")).toEqual([]);
    expect(otherAreas(user(["client"]), "cliente")).toEqual([]);
  });
});
