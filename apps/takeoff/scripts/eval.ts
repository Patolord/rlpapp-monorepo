/**
 * Scores a takeoff made by the AI agent against the one a person closed for the same drawings
 * (src/lib/eval). Three ways to run it, from apps/takeoff:
 *
 *   pnpm eval <referencia.takeoff.json> <candidato.takeoff.json> [--metrics custo.json] [--diff saida.takeoff.json]
 *   pnpm eval --set <casos.json>
 *   pnpm eval --run <referencia.takeoff.json> [--model claude-opus-5-5] [--effort high] [--save candidato.takeoff.json]
 *
 * `--run` drives the built-in AI SDK v7 agent loop against the app open in browser dev mode
 * (`pnpm -F takeoff dev`, default `http://localhost:1420`), fetches the resulting takeoff via
 * `/__eval/project`, compares it against the reference, and reports both accuracy and USD cost.
 * Uses `ANTHROPIC_API_KEY` from the environment (or `--base-url` + `--token` for the Convex proxy).
 *
 * A set file lists cases, with paths relative to it, and tags naming what is hard about each
 * PDF (the totals come per tag too):
 *
 *   { "cases": [ { "id": "obra-a", "tags": ["escaneado"],
 *                  "reference": "obra-a/referencia.takeoff.json",
 *                  "candidate": "obra-a/candidato.takeoff.json",
 *                  "metrics": "obra-a/metrics.json" } ] }
 *
 * Options: --json <file> writes the full comparison; --tol <pt> is how far apart two count
 * marks may be and still match (default 15 page points); --iou <0..1> the least overlap for two
 * outlines to be the same location (default 0.5); --out <file> writes the report instead of
 * printing it; --diff <file> (one pair / --run) writes a takeoff that shows right / missed / extra
 * on the reference's drawings, to open in the app; --save-transcript <file> (--run) writes what
 * the agent said and called on each turn, as Markdown.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import {
  DEFAULT_TAKEOFF_AGENT_EFFORT,
  DEFAULT_TAKEOFF_AGENT_MODEL,
  isTakeoffAgentEffort,
  type TakeoffAgentEffort,
} from "@rlpapp/shared/takeoff/agentModels";
import { compareTakeoffs } from "../src/lib/eval/compare";
import { diffProject } from "../src/lib/eval/diffProject";
import {
  type CaseResult,
  type EvalRunMetrics,
  formatReport,
  formatSet,
} from "../src/lib/eval/report";
import { fetchDevProject, formatTranscript, runEvalAgent } from "../src/lib/eval/runner";
import { migrateProject, type Project } from "../src/lib/types";

interface SetFile {
  cases?: {
    id?: unknown;
    tags?: unknown;
    reference?: unknown;
    candidate?: unknown;
    metrics?: unknown;
  }[];
}

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

function loadProject(path: string): Project {
  try {
    return migrateProject(JSON.parse(readFileSync(path, "utf8")));
  } catch (e) {
    return fail(`${path}: ${e instanceof Error ? e.message : String(e)}`);
  }
}

function loadMetrics(path: string): EvalRunMetrics {
  try {
    return JSON.parse(readFileSync(path, "utf8")) as EvalRunMetrics;
  } catch (e) {
    return fail(`${path}: ${e instanceof Error ? e.message : String(e)}`);
  }
}

const args = process.argv.slice(2);
const positional: string[] = [];
const flags = new Map<string, string>();
for (let i = 0; i < args.length; i++) {
  if (args[i].startsWith("--")) {
    const value = args[i + 1];
    if (value === undefined || value.startsWith("--")) fail(`${args[i]} precisa de um valor`);
    flags.set(args[i].slice(2), value);
    i++;
  } else {
    positional.push(args[i]);
  }
}

const number = (name: string): number | undefined => {
  const raw = flags.get(name);
  if (raw === undefined) return undefined;
  const v = Number(raw);
  if (!Number.isFinite(v) || v <= 0) fail(`--${name} precisa ser um número maior que zero`);
  return v;
};
const options = { tolerancePt: number("tol"), minIoU: number("iou") };

function emit(text: string, data: unknown) {
  const out = flags.get("out");
  if (out) {
    writeFileSync(out, text);
    console.log(`Relatório: ${out}`);
  } else {
    console.log(text);
  }
  const json = flags.get("json");
  if (json) {
    writeFileSync(json, JSON.stringify(data, null, 2));
    console.log(`Comparação completa: ${json}`);
  }
}

const runRefPath = flags.get("run");
const setPath = flags.get("set");

if (runRefPath) {
  const reference = loadProject(runRefPath);
  const devUrl = (flags.get("dev-url") ?? "http://localhost:1420").replace(/\/+$/, "");
  const model = flags.get("model") ?? DEFAULT_TAKEOFF_AGENT_MODEL;
  const rawEffort = flags.get("effort") ?? DEFAULT_TAKEOFF_AGENT_EFFORT;
  if (!isTakeoffAgentEffort(rawEffort)) {
    fail(`--effort inválido (${rawEffort}): use low, medium ou high`);
  }
  const effort: TakeoffAgentEffort = rawEffort;
  const maxTurns = number("max-turns") ?? 60;
  const maxTokensPerTurn = number("max-tokens") ?? 8192;
  const baseURL = flags.get("base-url");
  const authToken = flags.get("token");
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!baseURL && !apiKey) {
    fail(
      "Defina ANTHROPIC_API_KEY no ambiente (ou passe --base-url <proxy> --token <jwt>) para rodar --run",
    );
  }

  console.error(
    `Rodando agente embutido (${model}, effort=${effort}, maxTurns=${maxTurns}) em ${devUrl}…`,
  );
  const { metrics, transcript } = await runEvalAgent({
    model,
    effort,
    maxTurns,
    maxTokensPerTurn,
    prompt: flags.get("prompt"),
    apiKey,
    baseURL,
    authToken,
    mcpUrl: `${devUrl}/mcp`,
    onProgress: (line) => console.error(line),
  });

  const candidate = await fetchDevProject(devUrl);
  const savePath = flags.get("save");
  if (savePath) {
    writeFileSync(savePath, JSON.stringify(candidate, null, 2));
    console.log(`Candidato salvo: ${savePath}`);
  }
  const saveMetricsPath = flags.get("save-metrics");
  if (saveMetricsPath) {
    writeFileSync(saveMetricsPath, JSON.stringify(metrics, null, 2));
    console.log(`Métricas salvas: ${saveMetricsPath}`);
  }

  const saveTranscriptPath = flags.get("save-transcript");
  if (saveTranscriptPath) {
    writeFileSync(saveTranscriptPath, formatTranscript(transcript, metrics));
    console.log(`Transcrição salva: ${saveTranscriptPath}`);
  }

  const report = compareTakeoffs(reference, candidate, options);
  emit(formatReport(report, metrics), { report, metrics });
  const diff = flags.get("diff");
  if (diff) {
    writeFileSync(diff, JSON.stringify(diffProject(reference, report), null, 2));
    console.log(`Diferenças para abrir no app: ${diff}`);
  }
} else if (setPath) {
  let file: SetFile;
  try {
    file = JSON.parse(readFileSync(setPath, "utf8")) as SetFile;
  } catch (e) {
    fail(`${setPath}: ${e instanceof Error ? e.message : String(e)}`);
  }
  const base = dirname(resolve(setPath));
  const results: CaseResult[] = (file.cases ?? []).map((c, i) => {
    if (typeof c.reference !== "string" || typeof c.candidate !== "string") {
      fail(`${setPath}: o caso ${i + 1} precisa de "reference" e "candidate"`);
    }
    const metrics =
      typeof c.metrics === "string" ? loadMetrics(resolve(base, c.metrics)) : undefined;
    return {
      id: typeof c.id === "string" && c.id ? c.id : `caso-${i + 1}`,
      tags: Array.isArray(c.tags) ? c.tags.filter((t): t is string => typeof t === "string") : [],
      report: compareTakeoffs(
        loadProject(resolve(base, c.reference)),
        loadProject(resolve(base, c.candidate)),
        options,
      ),
      ...(metrics ? { metrics } : {}),
    };
  });
  if (results.length === 0) fail(`${setPath}: nenhum caso em "cases"`);
  emit(formatSet(results), results);
} else if (positional.length === 2) {
  const reference = loadProject(positional[0]);
  const metricsPath = flags.get("metrics");
  const metrics = metricsPath ? loadMetrics(metricsPath) : undefined;
  const report = compareTakeoffs(reference, loadProject(positional[1]), options);
  emit(formatReport(report, metrics), metrics ? { report, metrics } : report);
  const diff = flags.get("diff");
  if (diff) {
    writeFileSync(diff, JSON.stringify(diffProject(reference, report), null, 2));
    console.log(`Diferenças para abrir no app: ${diff}`);
  }
} else {
  fail(
    "Uso: pnpm eval <referencia.takeoff.json> <candidato.takeoff.json> [--metrics custo.json] [--diff saida.takeoff.json]\n" +
      "     pnpm eval --set <casos.json>\n" +
      "     pnpm eval --run <referencia.takeoff.json> [--model claude-opus-5-5] [--effort high] [--save candidato.takeoff.json]\n" +
      "Opções: --tol <pt>  --iou <0..1>  --json <arquivo>  --out <arquivo>  --dev-url <url>  --max-turns <n>  --save-transcript <arquivo>",
  );
}
