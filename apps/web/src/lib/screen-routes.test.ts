import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";

import { SCREENS, getScreen } from "@rlpapp/shared/auth/screens";
import { describe, expect, test } from "vitest";

const ROUTES_DIR = path.resolve(import.meta.dirname, "../routes");

/** Páginas sem lugar no mapa: entrada, convite, páginas, relatório e orçamento do cliente e textos públicos. */
const PUBLIC_ROUTES = [
  "/",
  "/cliente/$token",
  "/cliente/$token/pmoc/$planId",
  "/cliente/$token/visita/$orderId",
  "/convite",
  "/excluir-conta",
  "/login",
  "/orcamento/$token",
  "/politica-privacidade",
  "/relatorio/$token",
  "/sign-in",
  "/sign-up",
  "/suporte",
  "/takeoff/conectar",
];


function pageRoutes(): string[] {
  return readdirSync(ROUTES_DIR, { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith(".tsx"))
    .map((file) => file.split(path.sep).join("/"))
    .filter((file) => !/(^|\/)(__root|route|_painel)\.tsx$/.test(file))
    .filter((file) => {
      const source = readFileSync(path.join(ROUTES_DIR, file), "utf8");
      // Endereço antigo, que só redireciona: não monta componente, ou monta só o
      // redirecionamento das obras (`RelatoriosRedirect`).
      return /\bcomponent:/.test(source) && !source.includes("RelatoriosRedirect");
    })
    .map((file) => {
      const route = file
        .replace(/\.tsx$/, "")
        .replaceAll(".", "/")
        .split("/")
        .filter((part) => part !== "index" && part !== "_painel")
        .map((part) => part.replace(/_$/, ""))
        .join("/");
      return `/${route}`;
    })
    .filter((route) => !PUBLIC_ROUTES.includes(route));
}

describe("mapa de telas x rotas do web", () => {
  const mapped = SCREENS.flatMap(({ key }) => {
    const place = getScreen(key).web;
    return place ? [place.path, ...(place.details ?? [])] : [];
  });

  test("toda página está no mapa (packages/shared/src/auth/screens.ts)", () => {
    const missing = [...new Set(pageRoutes())].filter((route) => !mapped.includes(route));
    expect(missing).toEqual([]);
  });

  test("toda rota do mapa existe, uma vez só", () => {
    const routes = pageRoutes();
    expect(mapped.filter((route) => !routes.includes(route))).toEqual([]);
    expect(mapped.filter((route, i) => mapped.indexOf(route) !== i)).toEqual([]);
  });
});
