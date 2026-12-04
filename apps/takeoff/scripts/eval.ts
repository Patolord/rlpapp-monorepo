/**
 * Scores a takeoff made by the AI agent against the one a person closed for the same drawings
 * (src/lib/eval). Three ways to run it, from apps/takeoff:
 *
 *   pnpm eval <referencia.takeoff.json> <candidato.takeoff.json> [--metrics custo.json] [--diff saida.takeoff.json]
 *   pnpm eval --set <casos.json>
 *   pnpm eval --run <referencia.takeoff.json> [--model claude-opus-5-5] [--effort high] [--save candidato.takeoff.json]
 *
 * `--run` runs the agent against the app open in browser dev mode (`pnpm -F takeoff dev`,
 * default `http://localhost:1420`), reads the resulting takeoff from `/__eval/project`, compares
 * it against the reference, and reports accuracy and USD cost. Uses `ANTHROPIC_API_KEY` from
 * the environment (or `--base-url` + `--token` for the Convex proxy).
 *
 * By default `--run` runs the pass as the app runs it (src/lib/agent/pass/runner.ts `runPass`):
 * reading, planning, marking and checking, each run of a phase a fresh conversation with that
 * phase's system prompt, only its tools and the kickoff the app sends, a phase that does not get
 * done run again, and the plan approved with no one there. For that the tab has to be opened
 * with `&plan=auto`, which is how the dev app approves a plan by itself:
 *
 *   http://localhost:1420/?pdf=<caminho absoluto do PDF>&plan=auto[&catalog=<caminho do catalog.json>]
 *
 * (Vite serves files only from inside the repository: copy the PDF and the catalog to the
 * gitignored `samples/`; see AGENTS.md).
 * Without `&plan=auto` the pass stops at the approval and the report says so. Reload the tab
 * before each run: a pass goes on from where the takeoff stands.
 *
 * A pass is measured phase by phase. For every run of a phase: turns, tokens by kind, cost, wall
 * time, tool calls and tool errors, and whether it ended by itself or was cut. And each phase
 * against the reference, from the takeoff as that phase left it (src/lib/eval/phaseQuality.ts):
 * pages read in full and the inventory (reading); scales, locations and the reference's lines
 * that exist before marking (planning); counts and lengths (marking); the gaps the final review
 * lists and how the accuracy moved (checking). The report has a table per phase, `--json` and
 * `--save-metrics` carry it all under `metrics.pass`, and a set whose metrics files have that
 * block gets the totals per phase.
 *
 * Options of `--run`:
 *   --single                 one long conversation with the whole method and every tool, as the
 *                            agent ran before the pass was a workflow (no per-phase numbers);
 *                            --prompt <texto> replaces its opening message
 *   --phase-model <lista>    another model for some phases: reading=claude-haiku-5-5,marking=...
 *   --phase-effort <lista>   another effort for some phases: reading=low,checking=medium
 *   --max-turns <n>          model turns before a conversation is cut (default 60; in a pass,
 *                            each run of a phase); --max-tokens <n> output tokens per turn
 *   --dev-url <url>          where the app is open
 *   --save <file>            the takeoff the agent left; --save-metrics <file> what it spent
 *                            (the file a set's "metrics" points to)
 *   --save-phases <dir>      the takeoff as each run of a phase left it (01-reading-1.takeoff.json…)
 *   --save-transcript <file> what the agent said and called on each turn, as Markdown; a pass
 *                            is written phase after phase, each run under its heading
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
 * on the reference's drawings, to open in the app.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import {
  DEFAULT_TAKEOFF_AGENT_EFFORT,
  DEFAULT_TAKEOFF_AGENT_MODEL,
  isTakeoffAgentEffort,
  type TakeoffAgentEffort,
} from "@rlpapp/shared/takeoff/agentModels";
import { compareTakeoffs } from "../src/lib/eval/compare";
import { diffProject } from "../src/lib/eval/diffProject";
import { fetchDevProject } from "../src/lib/eval/host";
import { type PhaseSettings, parsePhaseSettings } from "../src/lib/eval/passMetrics";
import { outcomeLine } from "../src/lib/eval/passReport";
import { passQuality } from "../src/lib/eval/phaseQuality";
import {
  type CaseResult,
  type EvalRunMetrics,
  formatReport,
  formatSet,
} from "../src/lib/eval/report";
import { DEFAULT_DEV_URL, runEvalAgent, runEvalPass } from "../src/lib/eval/runner";
import { formatPassTranscript, formatTranscript } from "../src/lib/eval/transcript";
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

/** Flags that are on or off, with no value after them. */
const SWITCHES = new Set(["single"]);

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

const reason = (e: unknown) => (e instanceof Error ? e.message : String(e));

function loadProject(path: string): Project {
  try {
    return migrateProject(JSON.parse(readFileSync(path, "utf8")));
  } catch (e) {
    return fail(`${path}: ${reason(e)}`);
  }
}

function loadMetrics(path: string): EvalRunMetrics {
  try {
    return JSON.parse(readFileSync(path, "utf8")) as EvalRunMetrics;
  } catch (e) {
    return fail(`${path}: ${reason(e)}`);
  }
}

const args = process.argv.slice(2);
const positional: string[] = [];
const flags = new Map<string, string>();
const switches = new Set<string>();
for (let i = 0; i < args.length; i++) {
  if (!args[i].startsWith("--")) {
    positional.push(args[i]);
    continue;
  }
  const name = args[i].slice(2);
  if (SWITCHES.has(name)) {
    switches.add(name);
    continue;
  }
  const value = args[i + 1];
  if (value === undefined || value.startsWith("--")) fail(`${args[i]} precisa de um valor`);
  flags.set(name, value);
  i++;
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
  const devUrl = (flags.get("dev-url") ?? DEFAULT_DEV_URL).replace(/\/+$/, "");
  const model = flags.get("model") ?? DEFAULT_TAKEOFF_AGENT_MODEL;
  const rawEffort = flags.get("effort") ?? DEFAULT_TAKEOFF_AGENT_EFFORT;
  if (!isTakeoffAgentEffort(rawEffort)) {
    fail(`--effort inválido (${rawEffort}): use low, medium ou high`);
  }
  const effort: TakeoffAgentEffort = rawEffort;
  const maxTurns = number("max-turns") ?? 60;
  const maxTokensPerTurn = number("max-tokens") ?? 8192;
  const single = switches.has("single");
  let phases: PhaseSettings = {};
  if (single) {
    for (const flag of ["phase-model", "phase-effort", "save-phases"]) {
      if (flags.has(flag)) fail(`--${flag} só vale na passada por fases (sem --single)`);
    }
  } else {
    if (flags.has("prompt")) {
      fail(
        "--prompt só vale com --single: na passada cada fase abre com a mensagem que o app envia",
      );
    }
    try {
      phases = parsePhaseSettings(flags.get("phase-model"), flags.get("phase-effort"));
    } catch (e) {
      fail(reason(e));
    }
  }
  const baseURL = flags.get("base-url");
  const authToken = flags.get("token");
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!baseURL && !apiKey) {
    fail(
      "Defina ANTHROPIC_API_KEY no ambiente (ou passe --base-url <proxy> --token <jwt>) para rodar --run",
    );
  }
  const common = {
    model,
    effort,
    maxTurns,
    maxTokensPerTurn,
    apiKey,
    baseURL,
    authToken,
    devUrl,
    onProgress: (line: string) => console.error(line),
  };

  let candidate: Project;
  let metrics: EvalRunMetrics;
  let transcript: string;
  /** The pass did not run to an end the numbers can be read by: the exit code says so. */
  let broken = false;
  try {
    if (single) {
      console.error(
        `Rodando o agente numa conversa só (${model}, effort=${effort}, maxTurns=${maxTurns}) em ${devUrl}…`,
      );
      const run = await runEvalAgent({ ...common, prompt: flags.get("prompt") });
      candidate = await fetchDevProject(devUrl);
      metrics = run.metrics;
      transcript = formatTranscript(run.transcript, run.metrics);
      broken = Boolean(run.metrics.error);
    } else {
      console.error(
        `Rodando a passada por fases (${model}, effort=${effort}, até ${maxTurns} turnos por rodada de fase) em ${devUrl}…`,
      );
      console.error(
        "A aba do app precisa estar aberta com &plan=auto, para o plano ser aprovado sozinho.",
      );
      const run = await runEvalPass({ ...common, phases });
      candidate = run.candidate;
      metrics = run.metrics;
      if (metrics.pass) metrics.pass.quality = passQuality(reference, run.evidence, options);
      transcript = formatPassTranscript(run.phases, metrics);
      console.error(`Resultado da passada: ${outcomeLine(run.outcome)}.`);
      broken =
        run.outcome.status === "awaiting_approval" ||
        (run.outcome.status === "stopped" && run.outcome.reason === "error");

      const phasesDir = flags.get("save-phases");
      if (phasesDir) {
        mkdirSync(phasesDir, { recursive: true });
        run.evidence.snapshots.forEach((snapshot, i) => {
          const name = `${String(i + 1).padStart(2, "0")}-${snapshot.phase}-${snapshot.attempt}.takeoff.json`;
          writeFileSync(join(phasesDir, name), JSON.stringify(snapshot.project, null, 2));
        });
        console.log(`Takeoff ao fim de cada rodada de fase: ${phasesDir}`);
      }
    }
  } catch (e) {
    fail(reason(e));
  }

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
    writeFileSync(saveTranscriptPath, transcript);
    console.log(`Transcrição salva: ${saveTranscriptPath}`);
  }

  const report = compareTakeoffs(reference, candidate, options);
  emit(formatReport(report, metrics), { report, metrics });
  const diff = flags.get("diff");
  if (diff) {
    writeFileSync(diff, JSON.stringify(diffProject(reference, report), null, 2));
    console.log(`Diferenças para abrir no app: ${diff}`);
  }
  if (broken) process.exitCode = 1;
} else if (setPath) {
  let file: SetFile;
  try {
    file = JSON.parse(readFileSync(setPath, "utf8")) as SetFile;
  } catch (e) {
    fail(`${setPath}: ${reason(e)}`);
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
      "Opções: --tol <pt>  --iou <0..1>  --json <arquivo>  --out <arquivo>\n" +
      "Com --run (a passada por fases; a aba do app aberta com &plan=auto): --dev-url <url>  --max-turns <n>  --max-tokens <n>\n" +
      "     --phase-model reading=claude-haiku-5-5,…  --phase-effort reading=low,…\n" +
      "     --save <arquivo>  --save-metrics <arquivo>  --save-phases <pasta>  --save-transcript <arquivo>\n" +
      "     --single [--prompt <texto>]  (uma conversa só, com o método inteiro)",
  );
}
