/**
 * Score a takeoff against what the company budgeted for the same job, from the estimator's own
 * workbooks (README, "Avaliação contra a planilha da empresa"):
 *
 *   pnpm eval:budget <candidato.takeoff.json> --budget <Planilha Orçamentária.xlsx>
 *                    [--ducts <pasta ou Levantamento Dutos.xlsx>[,<outro>…]]
 *
 * The budget workbook gives the lines and quantities of each discipline tab (the tabs the
 * proposal's "Resumo" adds up; `--all-tabs` scores the alternatives beside them too), and the
 * "Levantamento Dutos Conforme Norma NBR 16401" workbooks give the duct runs behind the "Rede de
 * dutos" lines. There are no marks to compare: the report says which budget lines the takeoff
 * has, in what quantity, and what is missing or extra.
 *
 * Options: --out <file> writes the report instead of printing it; --json <file> the full
 * comparison; --tolerance <0..1> how far a quantity may be and count as right (default 0.1);
 * --reference <file> writes the workbooks as read, to check the reading itself.
 */
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { compareBudget } from "../src/lib/eval/budgetCompare";
import { formatBudgetReport, formatDuctsReport } from "../src/lib/eval/budgetReport";
import { parseBudgetWorkbook } from "../src/lib/eval/budgetWorkbook";
import { compareDucts, type DuctReference, parseDuctWorkbook } from "../src/lib/eval/ductReference";
import { migrateProject, type Project } from "../src/lib/types";
import { readWorkbook } from "./readWorkbook";

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}
const reason = (e: unknown) => (e instanceof Error ? e.message : String(e));

const SWITCHES = new Set(["all-tabs"]);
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

const budgetPath = flags.get("budget");
if (positional.length !== 1 || !budgetPath) {
  fail(
    "Uso: pnpm eval:budget <candidato.takeoff.json> --budget <planilha.xlsx> [--ducts <pasta ou arquivo.xlsx>[,…]]\n" +
      "Opções: --all-tabs  --tolerance <0..1>  --out <arquivo>  --json <arquivo>  --reference <arquivo>",
  );
}

let candidate: Project;
try {
  candidate = migrateProject(JSON.parse(readFileSync(positional[0], "utf8")));
} catch (e) {
  fail(`${positional[0]}: ${reason(e)}`);
}

let tolerance: number | undefined;
if (flags.has("tolerance")) {
  tolerance = Number(flags.get("tolerance"));
  if (!Number.isFinite(tolerance) || tolerance < 0 || tolerance >= 1) {
    fail("--tolerance precisa ser um número entre 0 e 1");
  }
}

const budget = parseBudgetWorkbook(
  await readWorkbook(budgetPath).catch((e) => fail(`${budgetPath}: ${reason(e)}`)),
);
if (budget.tabs.length === 0) fail(`${budgetPath}: nenhuma aba com linhas de orçamento`);

/** The duct workbooks of `--ducts`: files, or every .xlsx of a folder. */
function ductFiles(spec: string): string[] {
  return spec.split(",").flatMap((p) => {
    const path = p.trim();
    if (!path) return [];
    if (!statSync(path).isDirectory()) return [path];
    return readdirSync(path)
      .filter((f) => /\.xlsx$/i.test(f) && !f.startsWith("~$"))
      .sort()
      .map((f) => join(path, f));
  });
}

const ducts: DuctReference[] = [];
const ductSpec = flags.get("ducts");
if (ductSpec) {
  let files: string[];
  try {
    files = ductFiles(ductSpec);
  } catch (e) {
    fail(`--ducts: ${reason(e)}`);
  }
  for (const file of files) {
    // the system is in the file's name too: "Levantamento Dutos … - Tomada de Ar.xlsx"
    const named = basename(file)
      .replace(/\.xlsx$/i, "")
      .split(" - ")
      .slice(1)
      .join(" - ");
    const ref = parseDuctWorkbook(
      await readWorkbook(file).catch((e) => fail(`${file}: ${reason(e)}`)),
      named,
    );
    if (!ref) console.error(`${file}: não é uma planilha de levantamento de dutos; ignorada`);
    else ducts.push({ ...ref, system: named || ref.system });
  }
}

const report = compareBudget(budget, candidate, { allTabs: switches.has("all-tabs"), tolerance });
const ductsReport = ducts.length > 0 ? compareDucts(ducts, candidate) : null;
const text =
  formatBudgetReport(report, { budget: basename(budgetPath), candidate: basename(positional[0]) }) +
  (ductsReport ? `\n${formatDuctsReport(ductsReport)}` : "");

const out = flags.get("out");
if (out) {
  writeFileSync(out, text);
  console.log(`Relatório: ${out}`);
} else {
  console.log(text);
}
const json = flags.get("json");
if (json) {
  writeFileSync(json, JSON.stringify({ budget: report, ducts: ductsReport }, null, 2));
  console.log(`Comparação completa: ${json}`);
}
const reference = flags.get("reference");
if (reference) {
  writeFileSync(reference, JSON.stringify({ budget, ducts }, null, 2));
  console.log(`Planilhas como foram lidas: ${reference}`);
}
