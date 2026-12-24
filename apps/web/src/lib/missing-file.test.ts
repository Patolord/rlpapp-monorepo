import { readdirSync } from "node:fs";
import path from "node:path";

import { describe, expect, test } from "vitest";

import { isMissingStaticFile } from "./missing-file";

describe("isMissingStaticFile", () => {
  test.each([
    "/sw.js",
    "/assets/index-antigo.js",
    "/assets/pasta/x.css",
    "/apple-touch-icon.png",
    "/wp-login.php",
  ])("%s responde 404 curto", (pathname) => {
    expect(isMissingStaticFile(pathname)).toBe(true);
  });

  test.each([
    "/",
    "/suporte",
    "/mcp",
    "/.well-known/oauth-authorization-server",
    "/q/abc.js",
    "/engenharia/obras/obra-1.2",
    "/_serverFn/abc",
  ])("%s segue para o app", (pathname) => {
    expect(isMissingStaticFile(pathname)).toBe(false);
  });

  test("nenhuma rota da raiz é tomada por arquivo", () => {
    const routes = readdirSync(path.resolve(import.meta.dirname, "../routes"))
      .map((file) => `/${file.replace(/\.tsx?$/, "").replaceAll("[.]", ".")}`);
    expect(routes.filter(isMissingStaticFile)).toEqual([]);
  });
});
