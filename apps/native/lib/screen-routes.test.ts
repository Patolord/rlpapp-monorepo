import { readdirSync } from "node:fs";
import path from "node:path";

import { SCREENS, getScreen } from "@rlpapp/shared/auth/screens";
import { describe, expect, test } from "vitest";

const APP_DIR = path.resolve(import.meta.dirname, "../app");

/** Telas sem lugar no mapa: entrada. */
const PUBLIC_ROUTES = ["/(auth)/sign-in"];

/** Menus: só levam às telas do mapa que a pessoa abre. */
const MENU_ROUTES = ["/(tabs)/areas", "/(tabs)/engenharia"];

const routes = readdirSync(APP_DIR, { recursive: true, encoding: "utf8" })
  .filter((file) => /\.tsx$/.test(file))
  .map((file) => file.split(path.sep).join("/"))
  .filter((file) => !/(^|\/)(_layout|\+[\w-]+)\.tsx$/.test(file))
  .map((file) => `/${file.replace(/\.tsx$/, "").replace(/\/index$/, "")}`)
  .filter((route) => !PUBLIC_ROUTES.includes(route) && !MENU_ROUTES.includes(route));

const mapped = SCREENS.flatMap(({ key }) => {
  const place = getScreen(key).native;
  return place ? [place.path, ...(place.details ?? [])] : [];
});

describe("mapa de telas x rotas do app", () => {
  test("toda tela está no mapa (packages/shared/src/auth/screens.ts)", () => {
    expect(routes.filter((route) => !mapped.includes(route))).toEqual([]);
  });

  test("toda rota do mapa existe, uma vez só", () => {
    expect(mapped.filter((route) => !routes.includes(route))).toEqual([]);
    expect(mapped.filter((route, i) => mapped.indexOf(route) !== i)).toEqual([]);
  });
});
