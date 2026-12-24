// Conferências da release (.github/workflows/release.yml). Só lê o git e a API do GitHub.
//
//   node release.mjs check               o commit do staging pode ir para produção?
//   node release.mjs wait <sha> <desde>  espera a Vercel publicar o commit em produção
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

/** O mais recente do commit no ambiente; `since` descarta os anteriores a esta release. */
function webDeployment(environment, sha, since = "") {
  const [deployment] = api("deployments", { environment: `${environment} – ${VERCEL_PROJECT}`, sha })
    .filter((item) => item.created_at >= since);
  return deployment ? deploymentState(api(`deployments/${deployment.id}/statuses`)) : "pending";
}

const isAncestor = (a, b) => {
  try {
    git("merge-base", "--is-ancestor", a, b);
    return true;
  } catch {
    return false;
  }
};

function check() {
  const refs = git("for-each-ref", "--format=%(refname:short)", "refs/remotes/origin").split("\n");
  if (!refs.includes("origin/staging")) throw new ReleaseError("O branch staging não existe.");
  const sha = git("rev-parse", "origin/staging");
  const short = sha.slice(0, 8);

  if (!isAncestor(sha, "origin/master")) {
    throw new ReleaseError(
      `O staging está com ${short}, que não entrou no master. Rode Actions → Staging no master e teste de novo.`
    );
  }
  const live = refs.includes("origin/production") ? git("rev-parse", "origin/production") : null;
  if (live && !isAncestor(live, sha)) {
    throw new ReleaseError(`A produção (${live.slice(0, 8)}) está à frente do staging (${short}).`);
  }
  const { check_runs: checks } = api(`commits/${sha}/check-runs`, { check_name: CI_CHECK });
  if (checks[0]?.conclusion !== "success") {
    throw new ReleaseError(
      `O CI de ${short} não está verde (${checks[0]?.conclusion ?? checks[0]?.status ?? "não rodou"}).`
    );
  }
  const staging = webDeployment("Preview", sha);
  if (staging !== "live") {
    throw new ReleaseError(
      staging === "failed"
        ? `O deploy de ${short} no staging falhou; em produção falharia igual.`
        : `${short} ainda não está publicado no staging.`
    );
  }

  const tags = git("tag", "--list", "app-v*", "--sort=-creatordate").split("\n").filter(Boolean);
  const released = tags.find((tag) => git("rev-list", "-n1", tag) === sha);
  if (released) throw new ReleaseError(`${short} já foi publicado como ${released}.`);
  const tag = nextTag(tags, new Date());
  const previous = tags[0] ?? "";
  const range = previous || live;
  const commits = range ? git("log", "--first-parent", "--format=- %s", `${range}..${sha}`) : "";
  const summary = `## ${tag} (${short})\n\n${commits || "Sem release anterior para comparar."}\n`;
  console.log(summary);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, `sha=${sha}\ntag=${tag}\nprevious=${previous}\n`);
  }
}

/** Um build que falha pode aparecer só no status do commit, sem deployment no GitHub. */
function buildFailed(sha, since) {
  const status = api(`commits/${sha}/status`).statuses.find(
    (item) => item.context === `Vercel – ${VERCEL_PROJECT}`
  );
  return !!status && status.updated_at >= since && ["failure", "error"].includes(status.state);
}

async function wait(sha, since) {
  const deadline = Date.now() + WAIT_MINUTES * 60_000;
  while (Date.now() < deadline) {
    const state = webDeployment("Production", sha, since);
    if (state === "live") return console.log("Produção no ar.");
    if (state === "failed" || buildFailed(sha, since)) {
      throw new ReleaseError("O deploy de produção falhou. A versão anterior continua no ar; veja o log na Vercel.");
    }
    await new Promise((resolve) => setTimeout(resolve, 15_000));
  }
  throw new ReleaseError(
    `A Vercel não publicou em ${WAIT_MINUTES} minutos. Confira se o Production Branch do ${VERCEL_PROJECT} é "production".`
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
