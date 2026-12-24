import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";

import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from "@tanstack/react-router";
import { describe, expect, test } from "vitest";

import { isStaticDocument } from "./static-document";

const SRC = path.resolve(import.meta.dirname, "..");
const read = (file: string) => readFileSync(path.join(SRC, file), "utf8");

const staticRoutes = readdirSync(path.join(SRC, "routes"), { recursive: true, encoding: "utf8" })
  .filter((file) => file.endsWith(".tsx"))
  .map((file) => `routes/${file.split(path.sep).join("/")}`)
  .filter((file) => read(file).includes("semScripts: true"));

describe("páginas públicas sem scripts", () => {
  test("são as três de texto", () => {
    expect(staticRoutes.sort()).toEqual([
      "routes/excluir-conta.tsx",
      "routes/politica-privacidade.tsx",
      "routes/suporte.tsx",
    ]);
  });

  test.each(staticRoutes)("%s funciona sem JavaScript e tem o CSS gerado", (file) => {
    expect(read(file)).not.toMatch(/\bon[A-Z]\w*=|\buse(?:State|Effect|Query|Mutation)\b/);
    // Quem usa componente ou classe nova precisa entrar nos @source da folha pública.
    const sources = read("public-pages.css");
    expect(sources).toContain(`"./${file}"`);
    for (const [, name] of read(file).matchAll(/from "@\/(components\/[^"]+)"/g)) {
      expect(sources).toContain(`"./${name}.tsx"`);
    }
  });
});

describe("isStaticDocument", () => {
  async function matchesOf(address: string) {
    const root = createRootRoute();
    const support = createRoute({
      getParentRoute: () => root,
      path: "/suporte",
      staticData: { semScripts: true },
    });
    const login = createRoute({ getParentRoute: () => root, path: "/" });
    const router = createRouter({
      routeTree: root.addChildren([login, support]),
      history: createMemoryHistory({ initialEntries: [address] }),
      isServer: true,
    });
    await router.load();
    return router.state.matches;
  }

  test("vale para a página pública e não para as outras", async () => {
    expect(isStaticDocument(await matchesOf("/suporte"))).toBe(true);
    expect(isStaticDocument(await matchesOf("/"))).toBe(false);
  });

  test("endereço inexistente abaixo dela é o 404 normal do app", async () => {
    expect(isStaticDocument(await matchesOf("/suporte/nada"))).toBe(false);
  });
});
