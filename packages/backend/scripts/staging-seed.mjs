#!/usr/bin/env node
/**
 * Seed do staging: dados de trabalho de produção e um login de teste por acesso.
 *
 *   1. exporta um snapshot de produção (sem os arquivos do storage) para uma pasta temporária
 *      desta máquina: ele é completo, inclui RH, e é apagado no fim;
 *   2. deixa só as tabelas de COPIED_TABLES (scripts/staging-seed-snapshot.mjs): RH, credenciais,
 *      aparelhos, avisos e auditoria não entram no staging;
 *   3. importa no staging, substituindo tudo o que há lá;
 *   4. cria (ou regrava) os logins de teste, um por acesso (convex/testLogins.ts).
 *
 * Uso (em packages/backend, com a CLI do Convex logada num usuário do time):
 *   node scripts/staging-seed.mjs                      dados + logins
 *   node scripts/staging-seed.mjs --only logins        só os logins (troca a senha de todos)
 *   node scripts/staging-seed.mjs --only data          só os dados
 *   node scripts/staging-seed.mjs --snapshot arq.zip   usa um snapshot já exportado
 *
 * Opções:
 *   --source <deployment>   de onde vêm os dados (padrão: prod)
 *   --target <deployment>   para onde vão (padrão: staging)
 *   --password <senha>      senha dos logins de teste; sem ela vale STAGING_TEST_PASSWORD, e sem
 *                           as duas o script sorteia uma e a mostra no fim
 *
 * Sem login na CLI (CI, agentes), informe deploy keys no lugar dos nomes:
 *   STAGING_SEED_SOURCE_DEPLOY_KEY   chave do deployment de origem (basta exportar dados)
 *   STAGING_SEED_TARGET_DEPLOY_KEY   chave do deployment de destino
 *
 * O destino nunca é produção: o script recusa `prod` e, antes de importar, confere com o próprio
 * deployment se ele usa a instância de desenvolvimento do Clerk (testLogins:enabled).
 */
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { unzipSync, zipSync } from "fflate";
import { filterSnapshot } from "./staging-seed-snapshot.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const backendDir = resolve(here, "..");
const require = createRequire(import.meta.url);
const convexPackage = require.resolve("convex/package.json");
const convexBin = join(dirname(convexPackage), require(convexPackage).bin.convex);

const PRODUCTION_NAMES = new Set(["prod", "production"]);

function parseArgs(argv) {
  const args = { source: "prod", target: "staging", only: null, snapshot: null, password: null };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const value = () => {
      const next = argv[++i];
      if (!next) throw new Error(`${arg} pede um valor`);
      return next;
    };
    if (arg === "--source") args.source = value();
    else if (arg === "--target") args.target = value();
    else if (arg === "--only") args.only = value();
    else if (arg === "--snapshot") args.snapshot = value();
    else if (arg === "--password") args.password = value();
    else throw new Error(`argumento desconhecido: ${arg}`);
  }
  if (args.only !== null && args.only !== "data" && args.only !== "logins") {
    throw new Error("--only aceita data ou logins");
  }
  return args;
}

/** Nome do deployment de uma deploy key (`prod:nome|segredo`), sem revelar o segredo. */
function deploymentOfKey(key) {
  return key.split("|")[0].split(":").pop();
}

/**
 * Como a CLI escolhe o deployment: pela deploy key, quando informada, ou pelo nome
 * (`--deployment`), com o login de quem roda.
 */
function selector(name, key) {
  return key
    ? { label: deploymentOfKey(key), flags: [], env: { CONVEX_DEPLOY_KEY: key } }
    : { label: name, flags: ["--deployment", name], env: {} };
}

function convex(target, args, { capture = false } = {}) {
  const result = spawnSync(process.execPath, [convexBin, ...args, ...target.flags], {
    cwd: backendDir,
    env: { ...process.env, ...target.env },
    stdio: capture ? ["ignore", "pipe", "inherit"] : "inherit",
    encoding: "utf8",
  });
  if (result.status !== 0) {
    throw new Error(`convex ${args[0]} em ${target.label} falhou (código ${result.status})`);
  }
  return capture ? result.stdout : "";
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const source = selector(args.source, process.env.STAGING_SEED_SOURCE_DEPLOY_KEY);
  const target = selector(args.target, process.env.STAGING_SEED_TARGET_DEPLOY_KEY);

  if (PRODUCTION_NAMES.has(target.label) || target.label === source.label) {
    throw new Error(
      `destino recusado (${target.label}): o seed apaga os dados do destino e nunca roda em produção`,
    );
  }
  // A trava de verdade: só um deployment ligado ao Clerk de desenvolvimento responde `true`.
  const enabled = convex(target, ["run", "testLogins:enabled"], { capture: true }).trim();
  if (enabled !== "true") {
    throw new Error(
      `${target.label} não usa a instância de desenvolvimento do Clerk; o seed só roda em staging, dev e previews`,
    );
  }

  const workDir = mkdtempSync(join(tmpdir(), "rlp-staging-seed-"));
  try {
    if (args.only !== "logins") seedData(args, source, target, workDir);
    if (args.only !== "data") seedLogins(args, target);
  } finally {
    // o snapshot tem dados de produção: não fica no disco
    rmSync(workDir, { recursive: true, force: true });
  }
}

function seedData(args, source, target, workDir) {
  let snapshot = args.snapshot ? resolve(args.snapshot) : null;
  if (!snapshot) {
    snapshot = join(workDir, "snapshot.zip");
    console.log(`\n== Exportando ${source.label}`);
    convex(source, ["export", "--path", snapshot]);
  }

  const filtered = filterSnapshot(unzipSync(readFileSync(snapshot)));
  const seedZip = join(workDir, "staging-seed.zip");
  writeFileSync(seedZip, zipSync(filtered.files));
  console.log(`\n== ${filtered.copied.length} tabelas vão para ${target.label}`);
  console.log(`   ficam de fora: ${filtered.left.join(", ") || "nenhuma"}`);

  console.log(`\n== Importando em ${target.label} (substitui todos os dados)`);
  convex(target, ["import", "--replace-all", "--yes", seedZip]);
}

function seedLogins(args, target) {
  const given = args.password ?? process.env.STAGING_TEST_PASSWORD;
  const password = given ?? randomBytes(18).toString("base64url");
  console.log(`\n== Logins de teste em ${target.label}`);
  convex(target, ["run", "testLogins:seed", JSON.stringify({ password })]);
  if (!given) {
    console.log(`\nSenha sorteada para os logins de teste (guarde, não aparece de novo): ${password}`);
  }
}

try {
  main();
} catch (error) {
  console.error(`\nstaging-seed: ${error.message}`);
  process.exit(1);
}
