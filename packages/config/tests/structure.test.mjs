import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

import { ROOT, files, read } from "./repo.mjs";

const present = files.filter((file) => existsSync(path.join(ROOT, file)));
const code = present.filter(
  (file) => /\.(ts|tsx|mjs)$/.test(file) && !/(_generated\/|\.gen\.ts$|\.generated\.ts$)/.test(file)
);
const isTest = (file) => /\.(test|spec)\.tsx?$/.test(file);

const MAX_LINES = 600;
/** Arquivos que já passavam do limite, com o teto de cada um. A lista só encolhe. */
const OVERSIZED = JSON.parse(readFileSync(path.join(import.meta.dirname, "oversized.json"), "utf8"));

test(`arquivo de código tem até ${MAX_LINES} linhas`, () => {
  const lines = (file) => read(file).split("\n").length - 1;
  const problems = code
    .filter((file) => !isTest(file) && lines(file) > (OVERSIZED[file] ?? MAX_LINES))
    .map((file) => `${file}: ${lines(file)} linhas (teto ${OVERSIZED[file] ?? MAX_LINES})`);
  assert.deepEqual(problems, [], "Divida pelas costuras reais (componente, capacidade).");

  const stale = Object.keys(OVERSIZED).filter((file) => !code.includes(file) || lines(file) <= MAX_LINES);
  assert.deepEqual(stale, [], "Já cabem no limite: tire de oversized.json.");
});

const CATCH_ALL_ALLOWED = ["apps/web/src/lib/utils.ts", "packages/backend/tests/helpers.ts"];

test("não há arquivo genérico (utils, helpers, common, misc)", () => {
  const found = code.filter(
    (file) => /\/(utils?|helpers?|common|misc)\.(ts|tsx|mjs)$/.test(file) && !CATCH_ALL_ALLOWED.includes(file)
  );
  assert.deepEqual(found, [], "Dê ao arquivo o nome do que ele faz.");
});

/** O que o vitest de cada pacote inclui, mais o Playwright do web: fora daí, o teste nunca roda. */
const TEST_PATHS = [
  /^apps\/native\/lib\/.+\.test\.ts$/,
  /^apps\/(takeoff|web)\/src\/.+\.test\.ts$/,
  /^packages\/(backend|shared|takeoff-core|upcraft-ponto)\/tests\/.+\.test\.ts$/,
  /^apps\/web\/e2e\/.+\.spec\.ts$/,
];

test("todo teste está onde o vitest ou o Playwright o encontra", () => {
  const lost = present.filter((file) => isTest(file) && !TEST_PATHS.some((pattern) => pattern.test(file)));
  assert.deepEqual(lost, []);
});

test("nenhum .env está no repositório (secrets vêm do Doppler)", () => {
  const env = present.filter((file) => /(^|\/)\.env(\.|$)/.test(file) && !file.endsWith(".example"));
  assert.deepEqual(env, []);
});

/** Tabelas de rótulos que já estavam em dobro, em "arquivo:nome". A lista só encolhe. */
const DUPLICATED_LABELS = JSON.parse(
  readFileSync(path.join(import.meta.dirname, "duplicated-labels.json"), "utf8")
);

/** Tabelas `{ chave: "Rótulo" }` de um arquivo, com três entradas ou mais. */
function labelTables(file) {
  const table = /const (\w+)[^=\n]*=\s*\{\n((?:\s*(?:\/\/.*|"?[\w-]+"?: "[^"\n]*",?)\n)+)\s*\}/g;
  return [...read(file).matchAll(table)]
    .map(([, name, body]) => ({
      file,
      name,
      entries: [...body.matchAll(/^\s*"?([\w-]+)"?: ("[^"\n]*")/gm)].map(([, key, label]) => `${key}=${label}`),
    }))
    .filter(({ entries }) => entries.length >= 3);
}

test("cada tabela de rótulos mora num lugar só (compartilhada: packages/shared)", () => {
  const tables = present
    .filter((file) => /^(apps\/(web\/src|native|takeoff\/src)|packages\/shared\/src)\//.test(file))
    .filter((file) => /\.tsx?$/.test(file) && !isTest(file))
    .flatMap(labelTables);
  const repeated = tables
    .filter((a) =>
      tables.some((b) => a.file !== b.file && a.entries.every((entry) => b.entries.includes(entry)))
    )
    .map(({ file, name }) => `${file}:${name}`)
    .sort();
  assert.deepEqual(repeated, DUPLICATED_LABELS);
});
