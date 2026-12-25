// Conferências da release (.github/workflows/release.yml). Só lê o git e a API do GitHub.
//
//   node release.mjs check               o commit do staging pode ir para produção?
//   node release.mjs wait <sha>          espera a Vercel publicar o commit em produção
import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const REPO = process.env.GITHUB_REPOSITORY ?? "Patolord/rlpapp-monorepo";
const CI_CHECK = "Lint, Typecheck e Testes";
const VERCEL_PROJECT = "rlpapp-web";
const WAIT_MINUTES = 30;

const run = (cmd, ...args) => execFileSync(cmd, args, { encoding: "utf8" }).trim();
const git = (...args) => run("git", ...args);
const api = (path, params = {}) =>
  JSON.parse(
    run("gh", "api", "-X", "GET", `repos/${REPO}/${path}`,
      ...Object.entries(params).flatMap(([key, value]) => ["-f", `${key}=${value}`]))
  );

class ReleaseError extends Error {}

/** app-v2026.12.24, app-v2026.12.24.2… (data de Brasília). */
export function nextTag(existing, now) {
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(now);
  const base = `app-v${day.replaceAll("-", ".")}`;
  if (!existing.includes(base)) return base;
  let n = 2;
  while (existing.includes(`${base}.${n}`)) n += 1;
  return `${base}.${n}`;
}

/**
 * Situação do web num ambiente da Vercel. "Skipped" (nada do web mudou) chega como `inactive` e vale
 * como publicado: o que está no ar já é igual.
 */
export function deploymentState(statuses) {
  const latest = statuses[0]?.state;
  if (latest === "success" || latest === "inactive") return "live";
  if (latest === "failure" || latest === "error") return "failed";
  return "pending";
}

/** Produção não aceita "pulado": o commit de release tem de ter sido buildado. */
export function productionState(statuses) {
  if (statuses.some((status) => status.state === "success")) return "live";
  return statuses[0] && statuses[0].state !== "pending" ? "failed" : "pending";
}

/** Status do deployment mais recente do commit no ambiente. */
function webStatuses(environment, sha) {
  const [deployment] = api("deployments", { environment: `${environment} – ${VERCEL_PROJECT}`, sha });
  return deployment ? api(`deployments/${deployment.id}/statuses`) : [];
}

/** Versão do release.json, se foi este commit que o mudou. */
function releaseVersion(sha) {
  if (!git("diff", "--name-only", `${sha}^`, sha, "--", ":/release.json")) return null;
  return JSON.parse(git("show", `${sha}:release.json`)).version;
}

function output(values) {
  if (!process.env.GITHUB_OUTPUT) return;
  const lines = Object.entries(values).map(([key, value]) => `${key}=${value}\n`);
  appendFileSync(process.env.GITHUB_OUTPUT, lines.join(""));
}

function check() {
  const master = git("rev-parse", "origin/master");
  const tags = git("tag", "--list", "app-v*", "--sort=-creatordate").split("\n").filter(Boolean);
  const previous = tags[0] ?? "";

  // O último commit já é uma release: publicada, ou parada num deploy que falhou.
  const version = releaseVersion(master);
  if (version && tags.includes(version)) {
    throw new ReleaseError(`Nada novo no master desde ${version}.`);
  }
  if (version) {
    console.log(`Retomando ${version}: o commit já está no master, falta a produção ficar no ar.`);
    return output({ sha: master, tag: version, previous, resume: true });
  }

  const sha = git("rev-parse", "origin/staging");
  const short = sha.slice(0, 8);
  if (sha !== master) {
    throw new ReleaseError(
      `O staging (${short}) não está igual ao master (${master.slice(0, 8)}). Rode Actions → Staging no master e teste de novo.`
    );
  }
  const { check_runs: checks } = api(`commits/${sha}/check-runs`, { check_name: CI_CHECK });
  if (checks[0]?.conclusion !== "success") {
    throw new ReleaseError(
      `O CI de ${short} não está verde (${checks[0]?.conclusion ?? checks[0]?.status ?? "não rodou"}).`
    );
  }
  const staging = deploymentState(webStatuses("Preview", sha));
  if (staging !== "live") {
    throw new ReleaseError(
      staging === "failed"
        ? `O deploy de ${short} no staging falhou; em produção falharia igual.`
        : `${short} ainda não está publicado no staging.`
    );
  }

  const tag = nextTag(tags, new Date());
  const commits = previous ? git("log", "--first-parent", "--format=- %s", `${previous}..${sha}`) : "";
  const summary = `## ${tag} (${short})\n\n${commits || "Sem release anterior para comparar."}\n`;
  console.log(summary);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
  output({ sha, tag, previous, resume: false });
}

/** Um build que falha pode aparecer só no status do commit, sem deployment no GitHub. */
function buildFailed(sha) {
  const status = api(`commits/${sha}/status`).statuses.find(
    (item) => item.context === `Vercel – ${VERCEL_PROJECT}`
  );
  return !!status && ["failure", "error"].includes(status.state);
}

async function wait(sha) {
  const deadline = Date.now() + WAIT_MINUTES * 60_000;
  while (Date.now() < deadline) {
    const state = productionState(webStatuses("Production", sha));
    if (state === "live") return console.log("Produção no ar.");
    if (state === "failed" || buildFailed(sha)) {
      throw new ReleaseError("O deploy de produção falhou. A versão anterior continua no ar; veja o log na Vercel.");
    }
    await new Promise((resolve) => setTimeout(resolve, 15_000));
  }
  throw new ReleaseError(
    `A Vercel não publicou em ${WAIT_MINUTES} minutos. Veja o deployment de ${sha.slice(0, 8)} no projeto ${VERCEL_PROJECT}.`
  );
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [command, ...args] = process.argv.slice(2);
  try {
    if (command === "check") check();
    else if (command === "wait") await wait(...args);
    else throw new ReleaseError(`Comando desconhecido: ${command}`);
  } catch (error) {
    if (!(error instanceof ReleaseError)) throw error;
    console.log(`::error::${error.message}`);
    process.exit(1);
  }
}
