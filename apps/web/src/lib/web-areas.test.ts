import {
  ROLES,
  getPermissions,
  isStaff,
  resolveHomeArea,
  type Permission,
  type Role,
} from "@rlpapp/shared/auth/permissions";
import { screensFor, type ScreenUser } from "@rlpapp/shared/auth/screens";
import { describe, expect, test } from "vitest";

import { resolveWebArea, webAreasFor, webMenu, type WebArea } from "./web-areas";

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

function menu(area: WebArea, subject: ScreenUser): Record<string, string[]> {
  return Object.fromEntries(
    webMenu(area, subject).map((group) => [
      group.label ?? "",
      group.items.map((item) => item.label),
    ])
  );
}

const CONTA = { "Minha conta": ["Início", "Agentes (MCP)"] };

describe("webAreasFor", () => {
  test("cada um com as áreas que usa", () => {
    expect(webAreasFor(user(["director"]))).toEqual(["diretoria", "engenharia", "escritorio"]);
    expect(webAreasFor(user(["admin"]))).toEqual(["engenharia", "escritorio"]);
    expect(webAreasFor(user(["engenheiro"]))).toEqual(["engenharia"]);
    expect(webAreasFor(user(["compras"]))).toEqual(["escritorio"]);
    expect(webAreasFor(user(["client"]))).toEqual(["escritorio"]);
  });

  test("um acesso de outro departamento abre a outra área", () => {
    expect(webAreasFor(user(["engenharia"], ["rh.folha.read"]))).toEqual([
      "engenharia",
      "escritorio",
    ]);
    expect(webAreasFor(user(["rh"], ["obras.read"]))).toEqual(["engenharia", "escritorio"]);
  });

  test("toda tela de menu que a pessoa abre está em alguma área dela", () => {
    for (const subject of [
      ...ROLES.map((role) => user([role])),
      user(["engenharia"], ["rh.ponto.read", "compras.read"]),
      user(["compras", "rh"], ["obras.read"]),
    ]) {
      const shown = new Set(
        webAreasFor(subject).flatMap((area) =>
          webMenu(area, subject).flatMap((group) => group.items.map((item) => item.key))
        )
      );
      const missing = screensFor(subject, "web")
        .filter((screen) => screen.web?.menu && !shown.has(screen.key))
        .map((screen) => screen.key);
      expect(missing, subject.roles.join()).toEqual([]);
    }
  });
});

describe("webMenu", () => {
  test("a diretoria tem um menu curto, com a equipe à mão", () => {
    expect(menu("diretoria", user(["director"]))).toEqual({
      "": ["Painel", "Equipe e ponto", "Mapa"],
      Obras: ["Obras", "Contratos", "Medições"],
      "Compras e custos": [
        "Caixa",
        "Resultado das obras",
        "Ordens de compra",
        "Quadro de orçamentos",
        "Propostas",
        "Folha de pagamento",
      ],
      Administração: ["Usuários", "Telas e acessos"],
    });
  });

  test("a engenharia tem tudo o que usa na área dela", () => {
    expect(menu("engenharia", user(["engenharia"]))).toEqual({
      "": ["Início", "Obras", "Equipes", "Mapa"],
      Manutenção: ["Ordens de serviço", "Locais", "Preventivas", "Orçamentos de reparo", "PMOC", "Páginas dos clientes"],
      "Contratos e custos": [
        "Contratos",
        "Medições",
        "Quadro de orçamentos",
        "Propostas",
        "Ordens de compra",
      ],
      Apoio: [
        "Atendimentos",
        "Estoque central",
        "Nova movimentação",
        "Clientes",
        "Empreiteiros",
      ],
      "App Takeoff": ["Dutos", "VRF", "Gerais e presets", "IA"],
      Configurações: ["Política de Privacidade"],
      ...CONTA,
    });
  });

  test("o escritório vê só os módulos dele", () => {
    expect(Object.keys(menu("escritorio", user(["compras"])))).toEqual([
      "WhatsApp",
      "Compras",
      "Estoque",
      "App Takeoff",
      "Configurações",
      "Minha conta",
    ]);
    expect(menu("escritorio", user(["compras"])).Compras).toHaveLength(8);
    expect(menu("escritorio", user(["estoque"]))).toEqual({
      Estoque: ["Estoque central", "Nova movimentação", "Etiquetas de prateleira"],
      ...CONTA,
    });
    expect(menu("escritorio", user(["rh"]))).toEqual({
      "Recursos Humanos": ["Folha de pagamento", "Funcionários", "Ponto"],
      ...CONTA,
    });
  });

  test("ajuste individual acrescenta e tira telas", () => {
    const withoutContracts = user(["engenharia"], [], ["contratos.read"]);
    expect(menu("engenharia", withoutContracts)["Contratos e custos"]).toEqual([
      "Medições",
      "Quadro de orçamentos",
    ]);
    expect(menu("escritorio", user(["rh"], ["caixa.read"])).Financeiro).toEqual(["Caixa"]);
    const withPayroll = user(["engenharia"], ["rh.folha.read"]);
    expect(menu("escritorio", withPayroll)["Recursos Humanos"]).toEqual([
      "Folha de pagamento",
      "Funcionários",
    ]);
  });

  test("cliente e usuário ainda carregando", () => {
    expect(menu("escritorio", user(["client"]))).toEqual({ "Minha conta": ["Início"] });
    expect(webMenu("diretoria", undefined)).toEqual([]);
  });
});

describe("resolveWebArea", () => {
  const director = user(["director"]);

  test("começa na área da pessoa e lembra a última", () => {
    expect(resolveWebArea(director, "/mapa", null)).toBe("diretoria");
    expect(resolveWebArea(director, "/mapa", "engenharia")).toBe("engenharia");
    expect(resolveWebArea(user(["rh"], ["obras.read"]), "/rh/folha", null)).toBe("escritorio");
  });

  test("a página inicial de uma área troca para ela", () => {
    expect(resolveWebArea(director, "/engenharia", "diretoria")).toBe("engenharia");
    expect(resolveWebArea(director, "/engenharia/", "diretoria")).toBe("engenharia");
    expect(resolveWebArea(director, "/app", "escritorio")).toBe("diretoria");
    expect(resolveWebArea(director, "/conta", "diretoria")).toBe("escritorio");
  });

  test("um link para fora do menu passa para a área que tem a tela", () => {
    expect(resolveWebArea(director, "/engenharia/obras/aurora/predio", "diretoria")).toBe(
      "diretoria"
    );
    expect(resolveWebArea(director, "/engenharia/pmoc/abc", "diretoria")).toBe("engenharia");
    expect(resolveWebArea(director, "/compras/materiais", "engenharia")).toBe("escritorio");
  });

  test("ignora uma área que a pessoa não usa mais", () => {
    expect(resolveWebArea(user(["engenharia"]), "/mapa", "diretoria")).toBe("engenharia");
    expect(resolveWebArea(user(["engenharia"]), "/conta", null)).toBe("engenharia");
  });
});
