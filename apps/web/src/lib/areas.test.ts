import {
  can,
  getPermissions,
  isStaff,
  resolveHomeArea,
  type Permission,
  type Role,
} from "@rlpapp/shared/auth/permissions";
import type { ScreenUser } from "@rlpapp/shared/auth/screens";
import { describe, expect, test } from "vitest";

import {
  AREA_PERMISSIONS,
  UNIVERSAL_HOME_PATH,
  canOpenPage,
  resolveHomePath,
} from "./areas";

/** Usuário como `users.getCurrentUser` devolve (só o que a navegação lê). */
function user(roles: Role[], permissionGrants: Permission[] = []): ScreenUser {
  const subject = { roles, permissionGrants };
  return {
    roles,
    permissions: getPermissions(subject),
    isStaff: isStaff(subject),
    homeArea: resolveHomeArea(subject),
  };
}

describe("resolveHomePath", () => {
  test("cada acesso entra pela própria área", () => {
    expect(resolveHomePath(user(["director"]))).toBe("/app");
    expect(resolveHomePath(user(["engenheiro"]))).toBe("/engenharia");
    expect(resolveHomePath(user(["compras"]))).toBe("/compras");
    expect(resolveHomePath(user(["estoque"]))).toBe("/estoque");
    expect(resolveHomePath(user(["rh"]))).toBe("/rh");
    expect(resolveHomePath(user(["qr_operator"]))).toBe("/qr-operador");
  });

  test("só o app desktop (orçamentista): quadro de orçamentos, não a engenharia", () => {
    expect(user(["takeoff"]).homeArea).toBe("engenharia");
    expect(resolveHomePath(user(["takeoff"]))).toBe("/orcamentos");
  });

  test("área inicial que não abre cai na primeira que abre", () => {
    expect(resolveHomePath(user([], ["takeoff.config"]))).toBe("/takeoff/dutos");
    expect(resolveHomePath(user([], ["takeoff.use"]))).toBe("/takeoff/app");
    // O quadro vem antes da configuração do app desktop.
    expect(resolveHomePath(user(["takeoff"], ["takeoff.config"]))).toBe("/orcamentos");
    expect(resolveHomePath(user(["takeoff"], ["cadastros.read"]))).toBe(
      "/backoffice"
    );
  });

  test("sem nenhum acesso: início pessoal", () => {
    expect(resolveHomePath(user([]))).toBe(UNIVERSAL_HOME_PATH);
  });

  test("cliente vai para o portal", () => {
    expect(resolveHomePath(user(["client"]))).toBe("/portal");
  });
});

describe("canOpenPage", () => {
  test("Ordens de compra abre para quem vê contratos, sem abrir o resto de Compras", () => {
    const engineer = user(["engenharia"]);
    expect(can(engineer, ...AREA_PERMISSIONS.compras)).toBe(false);
    expect(canOpenPage(engineer, "/compras/ordens")).toBe(true);
    expect(canOpenPage(engineer, "/compras/ordens/")).toBe(true);
    expect(canOpenPage(engineer, "/compras")).toBe(false);
    expect(canOpenPage(engineer, "/compras/materiais")).toBe(false);
    expect(canOpenPage(engineer, "/compras/ordens-antigas")).toBe(false);
  });

  test("compras abre; quem não lê OCs, não", () => {
    expect(canOpenPage(user(["compras"]), "/compras/ordens")).toBe(true);
    expect(canOpenPage(user(["estoque"]), "/compras/ordens")).toBe(false);
    expect(canOpenPage(null, "/compras/ordens")).toBe(false);
  });

  test("a página da obra pede também a leitura de obras", () => {
    const stock = "/engenharia/obras/torre-sul/estoque";
    expect(canOpenPage(user(["engenharia"]), stock)).toBe(true);
    expect(canOpenPage(user(["estoque"]), stock)).toBe(false);
  });
});
