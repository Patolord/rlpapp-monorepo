#!/usr/bin/env node
/**
 * Seed do staging: dados de trabalho de produção e um login de teste por acesso.
 *
 *   1. exporta um snapshot de produção (sem os arquivos do storage) para uma pasta temporária
 *      desta máquina: ele é completo, inclui RH, e é apagado no fim ou se o seed for interrompido;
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
import { spawn } from "node:child_process";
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
/** Pasta temporária do seed, dentro do diretório temporário do sistema. */
const WORK_DIR_PREFIX = "rlp-staging-seed-";
/** Sinais que encerram o seed pelo meio; neles a pasta temporária é apagada antes de sair. */
const INTERRUPTIONS = ["SIGINT", "SIGTERM", "SIGHUP"];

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

/** A chamada da CLI em andamento, para encerrá-la junto se o seed for interrompido. */
let running = null;

function convex(target, args, { capture = false } = {}) {
  return new Promise((done, fail) => {
    const child = spawn(process.execPath, [convexBin, ...args, ...target.flags], {
      cwd: backendDir,
      env: { ...process.env, ...target.env },
      stdio: capture ? ["ignore", "pipe", "inherit"] : "inherit",
    });
    running = child;
    let output = "";
    child.stdout?.setEncoding("utf8").on("data", (chunk) => {
      output += chunk;
    });
    child.on("error", fail);
    child.on("close", (status) => {
      running = null;
      if (status === 0) done(output);
      else fail(new Error(`convex ${args[0]} em ${target.label} falhou (código ${status})`));
    });
  });
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const source = selector(args.source, process.env.STAGING_SEED_SOURCE_DEPLOY_KEY);
  const target = selector(args.target, process.env.STAGING_SEED_TARGET_DEPLOY_KEY);

  if (PRODUCTION_NAMES.has(target.label) || target.label === source.label) {
    throw new Error(
      `destino recusado (${target.label}): o seed apaga os dados do destino e nunca roda em produção`,
    );
  }
  // A trava de verdade: só um deployment ligado ao Clerk de desenvolvimento responde `true`.
  const enabled = (await convex(target, ["run", "testLogins:enabled"], { capture: true })).trim();
  if (enabled !== "true") {
    throw new Error(
      `${target.label} não usa a instância de desenvolvimento do Clerk; o seed só roda em staging, dev e previews`,
    );
  }

  // O snapshot tem dados de produção: não fica no disco, nem quando o seed é interrompido
  // (Ctrl+C, kill). Só um encerramento à força (kill -9, queda da máquina) deixa a pasta para trás.
  const workDir = mkdtempSync(join(tmpdir(), WORK_DIR_PREFIX));
  const removeWorkDir = () => rmSync(workDir, { recursive: true, force: true });
  const interrupted = (signal) => {
    running?.kill(signal);
    removeWorkDir();
    console.error(`\nstaging-seed: interrompido (${signal}); a pasta temporária foi apagada`);
    process.exit(1);
  };
  for (const signal of INTERRUPTIONS) process.once(signal, interrupted);
  try {
    if (args.only !== "logins") await seedData(args, source, target, workDir);
    if (args.only !== "data") await seedLogins(args, target);
  } finally {
    removeWorkDir();
    for (const signal of INTERRUPTIONS) process.off(signal, interrupted);
  }
}

async function seedData(args, source, target, workDir) {
  let snapshot = args.snapshot ? resolve(args.snapshot) : null;
  if (!snapshot) {
    snapshot = join(workDir, "snapshot.zip");
    console.log(`\n== Exportando ${source.label}`);
    await convex(source, ["export", "--path", snapshot]);
  }

  const filtered = filterSnapshot(unzipSync(readFileSync(snapshot)));
  const seedZip = join(workDir, "staging-seed.zip");
  writeFileSync(seedZip, zipSync(filtered.files));
  console.log(`\n== ${filtered.copied.length} tabelas vão para ${target.label}`);
  console.log(`   ficam de fora: ${filtered.left.join(", ") || "nenhuma"}`);

  console.log(`\n== Importando em ${target.label} (substitui todos os dados)`);
  await convex(target, ["import", "--replace-all", "--yes", seedZip]);
}

async function seedLogins(args, target) {
  const given = args.password ?? process.env.STAGING_TEST_PASSWORD;
  const password = given ?? randomBytes(18).toString("base64url");
  console.log(`\n== Logins de teste em ${target.label}`);
  await convex(target, ["run", "testLogins:seed", JSON.stringify({ password })]);
  if (!given) {
    console.log(`\nSenha sorteada para os logins de teste (guarde, não aparece de novo): ${password}`);
  }
}

try {
  await main();
} catch (error) {
  console.error(`\nstaging-seed: ${error.message}`);
  process.exit(1);
}
