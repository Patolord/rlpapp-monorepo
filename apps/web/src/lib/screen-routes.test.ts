import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";

import { SCREENS, getScreen } from "@rlpapp/shared/auth/screens";
import { describe, expect, test } from "vitest";

const ROUTES_DIR = path.resolve(import.meta.dirname, "../routes");

/** Páginas sem lugar no mapa: entrada, convite e textos públicos. */
const PUBLIC_ROUTES = [
  "/",
  "/convite",
  "/excluir-conta",
  "/login",
  "/politica-privacidade",
  "/sign-in",
  "/sign-up",
  "/suporte",
  "/takeoff/conectar",
];

/** Endereços antigos das obras, que só redirecionam (`RelatoriosRedirect`). */
const LEGACY_PREFIX = "/engenharia/relatorios";

function pageRoutes(): string[] {
  return readdirSync(ROUTES_DIR, { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith(".tsx"))
    .map((file) => file.split(path.sep).join("/"))
    .filter((file) => !/(^|\/)(__root|route|_painel)\.tsx$/.test(file))
    .filter((file) => {
      const source = readFileSync(path.join(ROUTES_DIR, file), "utf8");
      // Endereço antigo, que só redireciona: não monta componente.
      return /\bcomponent:/.test(source);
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
    .filter((route) => !PUBLIC_ROUTES.includes(route) && !route.startsWith(LEGACY_PREFIX));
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
