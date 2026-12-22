import {
  getPermissions,
  isStaff,
  resolveHomeArea,
  type Permission,
  type Role,
} from "@rlpapp/shared/auth/permissions";
import type { ScreenUser } from "@rlpapp/shared/auth/screens";
import { describe, expect, test } from "vitest";

import { screenAtPath, webMenu } from "./web-menu";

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

function menu(subject: ScreenUser): Record<string, string[]> {
  return Object.fromEntries(
    webMenu(subject).map((group) => [group.label, group.items.map((item) => item.label)])
  );
}

const CONTA = { "Minha conta": ["Início", "Agentes (MCP)"] };

describe("webMenu", () => {
  test("engenharia: a área dela, as OCs pelos contratos e o estoque das obras", () => {
    expect(menu(user(["engenharia"]))).toEqual({
      Engenharia: ["Obras", "Mapa", "Contratos", "Ordens de serviço", "PMOC"],
      WhatsApp: ["Atendimentos"],
      Orçamentos: ["Quadro de orçamentos"],
      Compras: ["Ordens de compra"],
      Estoque: ["Estoque central", "Nova movimentação"],
      Backoffice: ["Clientes", "Empreiteiros"],
      "App Takeoff": ["Dutos", "VRF", "Gerais e presets", "IA"],
      Configurações: ["Política de Privacidade"],
      ...CONTA,
    });
  });

  test("compras, estoque e RH veem só o que é deles", () => {
    expect(Object.keys(menu(user(["compras"])))).toEqual([
      "WhatsApp",
      "Compras",
      "Estoque",
      "App Takeoff",
      "Configurações",
      "Minha conta",
    ]);
    expect(menu(user(["compras"])).Compras).toHaveLength(8);
    expect(menu(user(["estoque"]))).toEqual({
      Estoque: ["Estoque central", "Nova movimentação", "Etiquetas de prateleira"],
      ...CONTA,
    });
    expect(menu(user(["rh"]))).toEqual({
      "Recursos Humanos": ["Folha de pagamento", "Funcionários", "Ponto"],
      ...CONTA,
    });
  });

  test("ajuste individual acrescenta e tira telas", () => {
    const withPayroll = menu(user(["engenharia"], ["rh.folha.read"]));
    expect(withPayroll["Recursos Humanos"]).toEqual(["Folha de pagamento", "Funcionários"]);
    const withoutContracts = menu(user(["engenharia"], [], ["contratos.read"]));
    expect(withoutContracts.Engenharia).not.toContain("Contratos");
    expect(withoutContracts.Compras).toBeUndefined();
  });

  test("a administração gere usuários e vê o mapa de telas", () => {
    expect(menu(user(["admin"])).Configurações).toEqual([
      "Usuários",
      "Telas e acessos",
      "Política de Privacidade",
    ]);
  });

  test("cliente e usuário ainda carregando", () => {
    expect(menu(user(["client"]))).toEqual({ "Minha conta": ["Início"] });
    expect(webMenu(undefined)).toEqual([]);
  });
});

describe("screenAtPath", () => {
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
});
