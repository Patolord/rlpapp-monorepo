// @vitest-environment node
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";

const CONVEX_DIR = fileURLToPath(new URL("../convex", import.meta.url));

/** O que o `convex dev` não registra (nome com mais de um ponto incluído) em `_generated/api.d.ts`. */
const NOT_MODULES = /^(_generated\/|schema\.ts$)|\.\w+\.ts$/;

test("_generated/api.d.ts está em dia com os arquivos de convex/ (rode pnpm dev:server)", () => {
  const onDisk = readdirSync(CONVEX_DIR, { recursive: true, encoding: "utf8" })
    .map((file) => file.replaceAll("\\", "/"))
    .filter((file) => file.endsWith(".ts") && !NOT_MODULES.test(file))
    .map((file) => file.replace(/\.ts$/, ""))
    .sort();
  const generated = readFileSync(`${CONVEX_DIR}/_generated/api.d.ts`, "utf8");
  const registered = [...generated.matchAll(/from "\.\.\/(.+)\.js"/g)].map(([, file]) => file).sort();
  expect(registered).toEqual(onDisk);
});
