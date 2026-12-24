import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

import { ROOT, files, read } from "./repo.mjs";

const present = files.filter((file) => existsSync(path.join(ROOT, file)));
const guides = present.filter((file) => /(^|\/)(AGENTS|CLAUDE)\.md$/.test(file));

const MAX_BYTES = 1500;

test(`os guias para agentes somam até ${MAX_BYTES} bytes`, () => {
  const size = guides.reduce((total, file) => total + Buffer.byteLength(read(file)), 0);
  assert.ok(
    size <= MAX_BYTES,
    `${size} bytes em ${guides.join(", ")}. Eles entram em toda conversa: regra que dá para verificar vira lint, tipo ou teste; explicação vai para o comentário do código ou o README.`
  );
});

test("links dos guias, do README e do CONTEXT levam a algo que existe", () => {
  const docs = [...guides, ...present.filter((file) => /(^|\/)(README|CONTEXT)\.md$/.test(file))];
  const broken = docs.flatMap((doc) =>
    [...read(doc).matchAll(/\]\((?!https?:|mailto:|#)([^)\s#]+)[^)]*\)/g)]
      .map(([, target]) => target)
      .filter((target) => !existsSync(path.join(ROOT, path.dirname(doc), target)))
      .map((target) => `${doc} -> ${target}`)
  );
  assert.deepEqual(broken, []);
});

test("todo `pnpm -F <pacote> <script>` citado nos documentos existe", () => {
  const packages = new Map(
    present
      .filter((file) => /^(apps|packages)\/[^/]+\/package\.json$/.test(file))
      .map((file) => JSON.parse(read(file)))
      .map(({ name, scripts = {}, dependencies = {}, devDependencies = {} }) => [
        name,
        { scripts, bins: { ...dependencies, ...devDependencies } },
      ])
  );
  const PNPM_COMMANDS = ["add", "exec", "install", "remove", "run"];
  const missing = present
    .filter((file) => file.endsWith(".md"))
    .flatMap((doc) =>
      [...read(doc).matchAll(/pnpm (?:-F|--filter) (@?[\w/-]+) ([\w:-]+)/g)]
        .filter(([, name, script]) => {
          const pkg = packages.get(name);
          return !pkg || !(script in pkg.scripts || script in pkg.bins || PNPM_COMMANDS.includes(script));
        })
        .map(([command]) => `${doc}: ${command}`)
    );
  assert.deepEqual(missing, []);
});
