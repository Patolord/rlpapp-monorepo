import { ConvexError, v } from "convex/values";
import {
  diagnoseTakeoffAgentRun,
  isTakeoffAgentDiagnosticIssue,
  type TakeoffAgentDiagnosticCode,
} from "@rlpapp/shared/takeoff/agentDiagnostics";
import {
  agentMonthKey,
  DEFAULT_TAKEOFF_AGENT_EFFORT,
  DEFAULT_TAKEOFF_AGENT_MODEL,
  DEFAULT_TAKEOFF_AGENT_SETTINGS,
  estimateAgentCallCostMicroUsd,
  formatUsdFromCents,
  isTakeoffAgentEffort,
  isTakeoffAgentModelId,
  isValidAgentMonthKey,
  MAX_AGENT_BUDGET_USD_CENTS,
  MAX_AGENT_INSTRUCTIONS_EXTRA_LEN,
  MAX_AGENT_PROMPT_VERSION_LEN,
  MAX_AGENT_TOKENS_PER_TURN,
  MAX_AGENT_TURNS_PER_RUN,
  MIN_AGENT_TOKENS_PER_TURN,
  MIN_AGENT_TURNS_PER_RUN,
  type TakeoffAgentEffort,
  type TakeoffAgentSettings,
  usdCentsToMicroUsd,
} from "@rlpapp/shared/takeoff/agentModels";
import {
  countTakeoffAgentPhaseOverrides,
  normalizeTakeoffAgentPhaseOverrides,
  resolveTakeoffAgentRunSettings,
  type TakeoffAgentPhaseOverridesInput,
} from "@rlpapp/shared/takeoff/agentPhaseSettings";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { getUserByIdentity } from "../../lib/auth";
import { ruleViolation } from "../../lib/domainErrors";
import { hasPermission } from "../../lib/rbac";
import {
  takeoffAgentCallStatus,
  takeoffAgentEffort,
  takeoffAgentPassPhase,
  takeoffAgentPhaseOverrides,
  takeoffAgentReviewStats,
  takeoffAgentRunPurpose,
  takeoffAgentRunStatus,
} from "../../schema/procurement";
import {
  MAX_UNIT_LABEL_LEN,
  takeoffAgentPassPlanAudit,
  takeoffAgentPassPlanAuditValidator,
} from "./takeoffAgentPass";
import {
  sanitizeTakeoffAgentPhaseOverrides,
  takeoffAgentSettingsForRun,
} from "./takeoffAgentPhaseSettings";
import { MAX_IN_FLIGHT_CALLS_PER_RUN } from "./takeoffAgentPolicy";
import { getTakeoffSetting, saveTakeoffSetting } from "./takeoffSettings";

/**
 * Built-in AI agent settings, usage ledger, monthly budget enforcement and
 * dashboard summaries for RLP Takeoff.
 */

const MAX_DASHBOARD_RECENT_RUNS = 50;
const MAX_RUN_DETAIL_CALLS = 250;
const MAX_TAKEOFF_NAME_LEN = 160;
const MAX_ERROR_MESSAGE_LEN = 400;
/**
 * Small budget buffer reserved per concurrent in-flight turn (US$ 0.25) so two
 * simultaneous turns cannot both pass a nearly-empty budget check.
 */
export const IN_FLIGHT_RESERVATION_MICRO_USD = 250_000;

export const takeoffAgentSettingsValidator = v.object({
  enabled: v.boolean(),
  model: v.string(),
  effort: takeoffAgentEffort,
  monthlyCompanyBudgetUsdCents: v.number(),
  monthlyUserBudgetUsdCents: v.number(),
  maxTurnsPerRun: v.number(),
  maxTokensPerTurn: v.number(),
  promptVersion: v.string(),
  instructionsExtra: v.optional(v.string()),
  /** Model, effort and turn limit per phase of the pass; absent = the values above. */
  phaseOverrides: v.optional(takeoffAgentPhaseOverrides),
  /** Run the lessons of a review by itself when the review is completed; absent = off. */
  autoReviewLessons: v.optional(v.boolean()),
  /** The reading phase runs on the server (takeoffAgentReading.ts); absent = off. */
  serverReading: v.optional(v.boolean()),
});

export const takeoffAgentClientStatusValidator = v.object({
  hasPermission: v.boolean(),
  enabled: v.boolean(),
  model: v.string(),
  effort: takeoffAgentEffort,
  maxTurnsPerRun: v.number(),
  maxTokensPerTurn: v.number(),
  promptVersion: v.string(),
  instructionsExtra: v.optional(v.string()),
  /** The editor runs the lessons of a review by itself when the review is completed. */
  autoReviewLessons: v.boolean(),
  /** The company turned the server reading on: a pass on the web may ask for it. */
  serverReading: v.boolean(),
  month: v.string(),
  companyUsedMicroUsd: v.number(),
  companyBudgetUsdCents: v.number(),
  userUsedMicroUsd: v.number(),
  userBudgetUsdCents: v.number(),
});

export const takeoffAgentDiagnosticCodeValidator = v.union(
  v.literal("normal"),
  v.literal("turn_limit"),
  v.literal("max_tokens"),
  v.literal("error"),
  v.literal("refusal"),
  v.literal("stalled"),
  v.literal("aborted"),
  v.literal("running"),
  v.literal("empty_no_calls"),
  v.literal("unknown")
);

export const takeoffAgentRunSummaryValidator = v.object({
  id: v.id("takeoffAgentRuns"),
  userId: v.id("users"),
  userName: v.string(),
  month: v.string(),
  takeoffExternalId: v.union(v.string(), v.null()),
  takeoffName: v.union(v.string(), v.null()),
  model: v.string(),
  effort: takeoffAgentEffort,
  promptVersion: v.string(),
  /** Fase da passada a que a execução pertence; null fora de uma passada. */
  passPhase: v.union(takeoffAgentPassPhase, v.null()),
  /** Para que a execução serviu quando não é chat nem fase (lições da revisão); null nas demais. */
  purpose: v.union(takeoffAgentRunPurpose, v.null()),
  /** Na marcação, o nome da unidade (a disciplina) que a execução marcou; null nas demais. */
  passUnit: v.union(v.string(), v.null()),
  /** Limite de turnos que vale para esta execução hoje (o da fase dela, ou o da empresa). */
  maxTurnsPerRun: v.number(),
  status: takeoffAgentRunStatus,
  turns: v.number(),
  inputTokens: v.number(),
  outputTokens: v.number(),
  cacheReadTokens: v.number(),
  cacheCreationTokens: v.number(),
  costMicroUsd: v.number(),
  reviewStats: v.union(takeoffAgentReviewStats, v.null()),
  errorMessage: v.union(v.string(), v.null()),
  startedAt: v.number(),
  endedAt: v.union(v.number(), v.null()),
  diagnostic: takeoffAgentDiagnosticCodeValidator,
  lastStopReason: v.union(v.string(), v.null()),
  lastCallStatus: v.union(takeoffAgentCallStatus, v.null()),
  lastCallError: v.union(v.string(), v.null()),
  lastToolsCalled: v.array(v.string()),
  lastOutputTokens: v.union(v.number(), v.null()),
  lastDurationMs: v.union(v.number(), v.null()),
});

export const takeoffAgentDiagnosticsSummaryValidator = v.object({
  totalRuns: v.number(),
  issueRuns: v.number(),
  normal: v.number(),
  turnLimit: v.number(),
  maxTokens: v.number(),
  error: v.number(),
  refusal: v.number(),
  stalled: v.number(),
  aborted: v.number(),
  running: v.number(),
  emptyNoCalls: v.number(),
  unknown: v.number(),
  maxTurnsObserved: v.number(),
  maxOutputTokensObserved: v.number(),
  nearTurnLimitCount: v.number(),
  nearTokenLimitCount: v.number(),
});

export const takeoffAgentCallDetailValidator = v.object({
  id: v.id("takeoffAgentCalls"),
  turn: v.number(),
  model: v.string(),
  inputTokens: v.number(),
  outputTokens: v.number(),
  cacheReadTokens: v.number(),
  cacheCreationTokens: v.number(),
  costMicroUsd: v.number(),
  requestBytes: v.number(),
  imageCount: v.number(),
  toolsCalled: v.array(v.string()),
  durationMs: v.number(),
  status: takeoffAgentCallStatus,
  stopReason: v.union(v.string(), v.null()),
  errorMessage: v.union(v.string(), v.null()),
  createdAt: v.number(),
});

export const takeoffAgentRunDetailValidator = v.object({
  run: takeoffAgentRunSummaryValidator,
  /** O plano da passada a que a execução pertence: o aprovado e os ajustes pedidos. */
  passPlan: v.union(takeoffAgentPassPlanAuditValidator, v.null()),
  settings: v.object({
    maxTurnsPerRun: v.number(),
    maxTokensPerTurn: v.number(),
    effort: takeoffAgentEffort,
  }),
  metrics: v.object({
    peakOutputTokens: v.number(),
    peakRequestBytes: v.number(),
    totalImages: v.number(),
    totalDurationMs: v.number(),
    errorTurns: v.number(),
    toolCounts: v.array(v.object({ name: v.string(), count: v.number() })),
  }),
  calls: v.array(takeoffAgentCallDetailValidator),
});

export const takeoffAgentUserSummaryValidator = v.object({
  userId: v.id("users"),
  userName: v.string(),
  runs: v.number(),
  turns: v.number(),
  inputTokens: v.number(),
  outputTokens: v.number(),
  cacheReadTokens: v.number(),
  costMicroUsd: v.number(),
  acceptedCount: v.number(),
  editedCount: v.number(),
  rejectedCount: v.number(),
});

export const takeoffAgentDashboardValidator = v.object({
  month: v.string(),
  settings: takeoffAgentSettingsValidator,
  meta: v.union(
    v.object({ updatedAt: v.number(), updatedBy: v.union(v.string(), v.null()) }),
    v.null()
  ),
  totals: v.object({
    runs: v.number(),
    turns: v.number(),
    inputTokens: v.number(),
    outputTokens: v.number(),
    cacheReadTokens: v.number(),
    cacheCreationTokens: v.number(),
    costMicroUsd: v.number(),
    acceptedCount: v.number(),
    editedCount: v.number(),
    rejectedCount: v.number(),
  }),
  diagnostics: takeoffAgentDiagnosticsSummaryValidator,
  byUser: v.array(takeoffAgentUserSummaryValidator),
  recentRuns: v.array(takeoffAgentRunSummaryValidator),
});

export async function getTakeoffAgentSettings(
  ctx: QueryCtx
): Promise<TakeoffAgentSettings> {
  const doc = await getTakeoffSetting(ctx, "agent");
  if (!doc) return { ...DEFAULT_TAKEOFF_AGENT_SETTINGS };
  const phaseOverrides = normalizeTakeoffAgentPhaseOverrides(doc.phaseOverrides);
  return {
    enabled: doc.enabled,
    model: isTakeoffAgentModelId(doc.model)
      ? doc.model
      : DEFAULT_TAKEOFF_AGENT_MODEL,
    effort: isTakeoffAgentEffort(doc.effort)
      ? doc.effort
      : DEFAULT_TAKEOFF_AGENT_EFFORT,
    monthlyCompanyBudgetUsdCents: doc.monthlyCompanyBudgetUsdCents,
    monthlyUserBudgetUsdCents: doc.monthlyUserBudgetUsdCents,
    maxTurnsPerRun: doc.maxTurnsPerRun,
    maxTokensPerTurn: doc.maxTokensPerTurn,
    promptVersion: doc.promptVersion || DEFAULT_TAKEOFF_AGENT_SETTINGS.promptVersion,
    ...(doc.instructionsExtra ? { instructionsExtra: doc.instructionsExtra } : {}),
    ...(phaseOverrides ? { phaseOverrides } : {}),
    ...(doc.autoReviewLessons ? { autoReviewLessons: true } : {}),
    ...(doc.serverReading ? { serverReading: true } : {}),
  };
}

export function sanitizeTakeoffAgentSettings(input: {
  enabled: boolean;
  model: string;
  effort: TakeoffAgentEffort;
  monthlyCompanyBudgetUsdCents: number;
  monthlyUserBudgetUsdCents: number;
  maxTurnsPerRun: number;
  maxTokensPerTurn: number;
  promptVersion: string;
  instructionsExtra?: string;
  phaseOverrides?: TakeoffAgentPhaseOverridesInput;
  autoReviewLessons?: boolean;
  serverReading?: boolean;
}): TakeoffAgentSettings {
  const model = input.model.trim();
  if (!isTakeoffAgentModelId(model)) {
    throw new ConvexError({
      code: "INVALID_SETTINGS",
      message: `Modelo desconhecido: ${model}`,
    });
  }
  if (!isTakeoffAgentEffort(input.effort)) {
    throw new ConvexError({
      code: "INVALID_SETTINGS",
      message: `Esforço inválido: ${String(input.effort)}`,
    });
  }

  const checkInt = (value: number, min: number, max: number, label: string): number => {
    if (!Number.isFinite(value)) {
      throw new ConvexError({
        code: "INVALID_SETTINGS",
        message: `${label}: informe um número válido`,
      });
    }
    const rounded = Math.round(value);
    if (rounded < min || rounded > max) {
      throw new ConvexError({
        code: "INVALID_SETTINGS",
        message: `${label}: deve ficar entre ${min} e ${max}`,
      });
    }
    return rounded;
  };

  const monthlyCompanyBudgetUsdCents = checkInt(
    input.monthlyCompanyBudgetUsdCents,
    0,
    MAX_AGENT_BUDGET_USD_CENTS,
    "Orçamento mensal da empresa"
  );
  const monthlyUserBudgetUsdCents = checkInt(
    input.monthlyUserBudgetUsdCents,
    0,
    MAX_AGENT_BUDGET_USD_CENTS,
    "Orçamento mensal por usuário"
  );
  const maxTurnsPerRun = checkInt(
    input.maxTurnsPerRun,
    MIN_AGENT_TURNS_PER_RUN,
    MAX_AGENT_TURNS_PER_RUN,
    "Máximo de turnos por execução"
  );
  const maxTokensPerTurn = checkInt(
    input.maxTokensPerTurn,
    MIN_AGENT_TOKENS_PER_TURN,
    MAX_AGENT_TOKENS_PER_TURN,
    "Máximo de tokens por turno"
  );

  const promptVersion = input.promptVersion.trim() || "v1";
  if (promptVersion.length > MAX_AGENT_PROMPT_VERSION_LEN) {
    throw new ConvexError({
      code: "INVALID_SETTINGS",
      message: `Versão do prompt com mais de ${MAX_AGENT_PROMPT_VERSION_LEN} caracteres`,
    });
  }

  const instructionsExtra = input.instructionsExtra?.trim() || undefined;
  if (
    instructionsExtra &&
    instructionsExtra.length > MAX_AGENT_INSTRUCTIONS_EXTRA_LEN
  ) {
    throw new ConvexError({
      code: "INVALID_SETTINGS",
      message: `Instruções adicionais com mais de ${MAX_AGENT_INSTRUCTIONS_EXTRA_LEN} caracteres`,
    });
  }

  const phaseOverrides = sanitizeTakeoffAgentPhaseOverrides(input.phaseOverrides);

  return {
    enabled: Boolean(input.enabled),
    model,
    effort: input.effort,
    monthlyCompanyBudgetUsdCents,
    monthlyUserBudgetUsdCents,
    maxTurnsPerRun,
    maxTokensPerTurn,
    promptVersion,
    ...(instructionsExtra ? { instructionsExtra } : {}),
    ...(phaseOverrides ? { phaseOverrides } : {}),
    // stored only when on: off is the absence of the field, as before it existed
    ...(input.autoReviewLessons === true ? { autoReviewLessons: true } : {}),
    // left out when off, so the stored settings of a company that never used it stay as they were
    ...(input.serverReading === true ? { serverReading: true } : {}),
  };
}

export async function saveTakeoffAgentSettings(
  ctx: MutationCtx,
  user: Doc<"users">,
  input: Parameters<typeof sanitizeTakeoffAgentSettings>[0]
): Promise<void> {
  const clean = sanitizeTakeoffAgentSettings(input);
  const phasesWithOverride = countTakeoffAgentPhaseOverrides(clean.phaseOverrides);
  await saveTakeoffSetting(
    ctx,
    user,
    "agent",
    clean,
    "IA integrada do App Takeoff",
    `${clean.enabled ? "ativada" : "desativada"} · ${clean.model} (${clean.effort})` +
      (phasesWithOverride > 0
        ? ` · ${phasesWithOverride} ${phasesWithOverride === 1 ? "fase com ajuste próprio" : "fases com ajuste próprio"}`
        : "") +
      (clean.autoReviewLessons ? " · lições da revisão automáticas" : "") +
      (clean.serverReading ? " · leitura no servidor" : "")
  );
}

interface MonthlyUsageDelta {
  runs?: number;
  turns?: number;
  inputTokens?: number;
  outputTokens?: number;
  cacheReadTokens?: number;
  cacheCreationTokens?: number;
  costMicroUsd?: number;
  inFlightCalls?: number;
  acceptedCount?: number;
  editedCount?: number;
  rejectedCount?: number;
}

export async function bumpMonthlyUsage(
  ctx: MutationCtx,
  args: {
    month: string;
    userId: Id<"users">;
    now: number;
    delta: MonthlyUsageDelta;
  }
): Promise<void> {
  const existing = await ctx.db
    .query("takeoffAgentMonthlyUsage")
    .withIndex("by_month_user", (q) =>
      q.eq("month", args.month).eq("userId", args.userId)
    )
    .unique();
  const d = args.delta;
  if (!existing) {
    await ctx.db.insert("takeoffAgentMonthlyUsage", {
      month: args.month,
      userId: args.userId,
      runs: Math.max(0, d.runs ?? 0),
      turns: Math.max(0, d.turns ?? 0),
      inputTokens: Math.max(0, d.inputTokens ?? 0),
      outputTokens: Math.max(0, d.outputTokens ?? 0),
      cacheReadTokens: Math.max(0, d.cacheReadTokens ?? 0),
      cacheCreationTokens: Math.max(0, d.cacheCreationTokens ?? 0),
      costMicroUsd: Math.max(0, d.costMicroUsd ?? 0),
      inFlightCalls: Math.max(0, d.inFlightCalls ?? 0),
      acceptedCount: Math.max(0, d.acceptedCount ?? 0),
      editedCount: Math.max(0, d.editedCount ?? 0),
      rejectedCount: Math.max(0, d.rejectedCount ?? 0),
      updatedAt: args.now,
    });
    return;
  }
  await ctx.db.patch("takeoffAgentMonthlyUsage", existing._id, {
    runs: Math.max(0, existing.runs + (d.runs ?? 0)),
    turns: Math.max(0, existing.turns + (d.turns ?? 0)),
    inputTokens: Math.max(0, existing.inputTokens + (d.inputTokens ?? 0)),
    outputTokens: Math.max(0, existing.outputTokens + (d.outputTokens ?? 0)),
    cacheReadTokens: Math.max(
      0,
      existing.cacheReadTokens + (d.cacheReadTokens ?? 0)
    ),
    cacheCreationTokens: Math.max(
      0,
      existing.cacheCreationTokens + (d.cacheCreationTokens ?? 0)
    ),
    costMicroUsd: Math.max(0, existing.costMicroUsd + (d.costMicroUsd ?? 0)),
    inFlightCalls: Math.max(0, existing.inFlightCalls + (d.inFlightCalls ?? 0)),
    acceptedCount: Math.max(0, existing.acceptedCount + (d.acceptedCount ?? 0)),
    editedCount: Math.max(0, existing.editedCount + (d.editedCount ?? 0)),
    rejectedCount: Math.max(0, existing.rejectedCount + (d.rejectedCount ?? 0)),
    updatedAt: args.now,
  });
}

export async function listMonthlyUsageRows(
  ctx: QueryCtx,
  month: string
): Promise<Doc<"takeoffAgentMonthlyUsage">[]> {
  // At most one row per active user in the month — bounded by company headcount.
  // eslint-disable-next-line @convex-dev/no-collect-in-query
  return await ctx.db
    .query("takeoffAgentMonthlyUsage")
    .withIndex("by_month", (q) => q.eq("month", month))
    .collect();
}

async function listRecentMonthlyRuns(
  ctx: QueryCtx,
  month: string
): Promise<Doc<"takeoffAgentRuns">[]> {
  return await ctx.db
    .query("takeoffAgentRuns")
    .withIndex("by_month_startedAt", (q) => q.eq("month", month))
    .order("desc")
    .take(MAX_DASHBOARD_RECENT_RUNS);
}

export function summarizeMonthlySpend(
  rows: readonly Doc<"takeoffAgentMonthlyUsage">[],
  userId: Id<"users">
): {
  company: { costMicroUsd: number; inFlightCalls: number };
  mine: { costMicroUsd: number; inFlightCalls: number };
} {
  let companyCost = 0;
  let companyInFlight = 0;
  let userCost = 0;
  let userInFlight = 0;
  for (const row of rows) {
    companyCost += row.costMicroUsd;
    companyInFlight += Math.max(0, row.inFlightCalls);
    if (row.userId === userId) {
      userCost += row.costMicroUsd;
      userInFlight += Math.max(0, row.inFlightCalls);
    }
  }
  return {
    company: { costMicroUsd: companyCost, inFlightCalls: companyInFlight },
    mine: { costMicroUsd: userCost, inFlightCalls: userInFlight },
  };
}

export async function getTakeoffAgentClientStatus(
  ctx: QueryCtx,
  user: Doc<"users">,
  now: number
) {
  const settings = await getTakeoffAgentSettings(ctx);
  const month = agentMonthKey(now);
  const usageRows = await listMonthlyUsageRows(ctx, month);
  const { company, mine } = summarizeMonthlySpend(usageRows, user._id);

  return {
    hasPermission: hasPermission(user, "takeoff.agente"),
    enabled: settings.enabled,
    model: settings.model,
    effort: settings.effort,
    maxTurnsPerRun: settings.maxTurnsPerRun,
    maxTokensPerTurn: settings.maxTokensPerTurn,
    promptVersion: settings.promptVersion,
    ...(settings.instructionsExtra
      ? { instructionsExtra: settings.instructionsExtra }
      : {}),
    autoReviewLessons: settings.autoReviewLessons === true,
    serverReading: settings.serverReading === true,
    month,
    companyUsedMicroUsd: company.costMicroUsd,
    companyBudgetUsdCents: settings.monthlyCompanyBudgetUsdCents,
    userUsedMicroUsd: mine.costMicroUsd,
    userBudgetUsdCents: settings.monthlyUserBudgetUsdCents,
  };
}

function clipOpt(value: string | undefined, max: number): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed.slice(0, max) : undefined;
}

export async function startTakeoffAgentRun(
  ctx: MutationCtx,
  user: Doc<"users">,
  args: {
    takeoffExternalId?: string;
    takeoffName?: string;
    passId?: Id<"takeoffAgentPasses">;
    passPhase?: Doc<"takeoffAgentRuns">["passPhase"];
    purpose?: Doc<"takeoffAgentRuns">["purpose"];
    /** O nome da unidade da marcação que a execução marca (uma disciplina). */
    passUnit?: string;
  }
) {
  // uma execução com finalidade própria não é uma fase da passada: os ajustes
  // por fase não valem para ela e ela não entra na contagem de rodadas
  if (args.purpose && (args.passId || args.passPhase)) {
    throw ruleViolation(
      "Uma execução com finalidade própria não pode pertencer a uma fase da passada."
    );
  }
  // uma rodada de fase só entra na passada de quem a iniciou
  if (args.passId) {
    const pass = await ctx.db.get("takeoffAgentPasses", args.passId);
    if (!pass || pass.userId !== user._id) {
      throw new ConvexError({
        code: "NOT_FOUND",
        message: "Passada do agente não encontrada.",
      });
    }
  }
  const settings = await getTakeoffAgentSettings(ctx);
  if (!settings.enabled) {
    throw new ConvexError({
      code: "AGENT_DISABLED",
      message: "A IA integrada do App Takeoff está desativada nas configurações da empresa.",
    });
  }
  // a run of a phase of the pass gets the phase's model, effort and turn limit
  const runSettings = resolveTakeoffAgentRunSettings(settings, args.passPhase);
  const passUnit =
    args.passId && args.passPhase === "marking"
      ? clipOpt(args.passUnit, MAX_UNIT_LABEL_LEN)
      : undefined;
  const now = Date.now();
  const month = agentMonthKey(now);
  const usageRows = await listMonthlyUsageRows(ctx, month);
  const { company, mine } = summarizeMonthlySpend(usageRows, user._id);

  if (
    settings.monthlyCompanyBudgetUsdCents > 0 &&
    company.costMicroUsd >= usdCentsToMicroUsd(settings.monthlyCompanyBudgetUsdCents)
  ) {
    throw new ConvexError({
      code: "BUDGET_EXHAUSTED",
      message: `Orçamento mensal da empresa esgotado (${formatUsdFromCents(settings.monthlyCompanyBudgetUsdCents)}).`,
    });
  }
  if (
    settings.monthlyUserBudgetUsdCents > 0 &&
    mine.costMicroUsd >= usdCentsToMicroUsd(settings.monthlyUserBudgetUsdCents)
  ) {
    throw new ConvexError({
      code: "BUDGET_EXHAUSTED",
      message: `Seu orçamento mensal da IA foi atingido (${formatUsdFromCents(settings.monthlyUserBudgetUsdCents)}).`,
    });
  }

  const runId = await ctx.db.insert("takeoffAgentRuns", {
    userId: user._id,
    month,
    takeoffExternalId: clipOpt(args.takeoffExternalId, 120),
    takeoffName: clipOpt(args.takeoffName, MAX_TAKEOFF_NAME_LEN),
    model: runSettings.model,
    effort: runSettings.effort,
    promptVersion: settings.promptVersion,
    status: "running",
    turns: 0,
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheCreationTokens: 0,
    costMicroUsd: 0,
    inFlightCalls: 0,
    ...(args.passId ? { passId: args.passId } : {}),
    // the phase stays on the run: its turn limit is looked up by it on each turn
    ...(args.passPhase ? { passPhase: args.passPhase } : {}),
    ...(args.purpose ? { purpose: args.purpose } : {}),
    // só a marcação roda por unidade, e só dentro de uma passada
    ...(passUnit ? { passUnit } : {}),
    startedAt: now,
    updatedAt: now,
  });

  await bumpMonthlyUsage(ctx, {
    month,
    userId: user._id,
    now,
    delta: { runs: 1 },
  });

  return {
    runId,
    model: runSettings.model,
    effort: runSettings.effort,
    maxTurnsPerRun: runSettings.maxTurnsPerRun,
    maxTokensPerTurn: settings.maxTokensPerTurn,
    promptVersion: settings.promptVersion,
    ...(settings.instructionsExtra
      ? { instructionsExtra: settings.instructionsExtra }
      : {}),
  };
}

export async function finishTakeoffAgentRun(
  ctx: MutationCtx,
  user: Doc<"users">,
  args: {
    runId: Id<"takeoffAgentRuns">;
    status: "completed" | "aborted" | "error";
    errorMessage?: string;
  }
): Promise<void> {
  const run = await ctx.db.get("takeoffAgentRuns", args.runId);
  if (!run || run.userId !== user._id) {
    throw new ConvexError({
      code: "RUN_NOT_FOUND",
      message: "Execução do agente não encontrada.",
    });
  }
  const now = Date.now();
  await ctx.db.patch("takeoffAgentRuns", run._id, {
    status: args.status,
    errorMessage: clipOpt(args.errorMessage, MAX_ERROR_MESSAGE_LEN),
    updatedAt: now,
    endedAt: run.endedAt ?? now,
  });
}

export async function reportTakeoffAgentReviewStats(
  ctx: MutationCtx,
  user: Doc<"users">,
  args: {
    runId: Id<"takeoffAgentRuns">;
    pending: number;
    accepted: number;
    edited: number;
    rejected: number;
  }
): Promise<void> {
  const run = await ctx.db.get("takeoffAgentRuns", args.runId);
  if (!run || run.userId !== user._id) {
    throw new ConvexError({
      code: "RUN_NOT_FOUND",
      message: "Execução do agente não encontrada.",
    });
  }
  const clamp = (n: number) => (Number.isFinite(n) && n > 0 ? Math.floor(n) : 0);
  const now = Date.now();
  const nextPending = clamp(args.pending);
  const nextAccepted = clamp(args.accepted);
  const nextEdited = clamp(args.edited);
  const nextRejected = clamp(args.rejected);
  const prevAccepted = run.reviewStats?.accepted ?? 0;
  const prevEdited = run.reviewStats?.edited ?? 0;
  const prevRejected = run.reviewStats?.rejected ?? 0;

  await ctx.db.patch("takeoffAgentRuns", run._id, {
    reviewStats: {
      pending: nextPending,
      accepted: nextAccepted,
      edited: nextEdited,
      rejected: nextRejected,
      updatedAt: now,
    },
    updatedAt: now,
  });

  await bumpMonthlyUsage(ctx, {
    month: run.month,
    userId: run.userId,
    now,
    delta: {
      acceptedCount: nextAccepted - prevAccepted,
      editedCount: nextEdited - prevEdited,
      rejectedCount: nextRejected - prevRejected,
    },
  });
}

export const authorizeTurnResultValidator = v.union(
  v.object({
    ok: v.literal(true),
    runId: v.id("takeoffAgentRuns"),
    userId: v.id("users"),
    month: v.string(),
    turn: v.number(),
    settings: takeoffAgentSettingsValidator,
  }),
  v.object({
    ok: v.literal(false),
    status: v.number(),
    code: v.string(),
    message: v.string(),
  })
);

/**
 * Called by `gateway/takeoffAgentProxy.ts` before forwarding each turn to
 * Anthropic. Runs under the caller's JWT identity so Convex verifies auth,
 * RBAC, kill switch, monthly budgets and turn/concurrency caps atomically.
 */
export async function authorizeTakeoffAgentTurn(
  ctx: MutationCtx,
  args: {
    runId?: string;
    takeoffExternalId?: string;
    takeoffName?: string;
  }
) {
  let user: Doc<"users"> | null;
  try {
    user = await getUserByIdentity(ctx);
  } catch (err) {
    if (err instanceof ConvexError) {
      const data = err.data as { code?: string; message?: string } | null;
      if (data?.code === "FORBIDDEN") {
        return {
          ok: false as const,
          status: 403,
          code: "FORBIDDEN",
          message:
            typeof data.message === "string" ? data.message : "Acesso negado.",
        };
      }
    }
    return {
      ok: false as const,
      status: 401,
      code: "UNAUTHENTICATED",
      message:
        "Sessão inválida ou expirada. Entre novamente com a conta da empresa.",
    };
  }
  if (!user) {
    return {
      ok: false as const,
      status: 401,
      code: "UNAUTHENTICATED",
      message: "Sessão inválida ou expirada. Entre novamente com a conta da empresa.",
    };
  }
  if (!user.isActive) {
    return {
      ok: false as const,
      status: 403,
      code: "FORBIDDEN",
      message: "Usuário desativado.",
    };
  }
  if (!hasPermission(user, "takeoff.agente")) {
    return {
      ok: false as const,
      status: 403,
      code: "FORBIDDEN",
      message: "Seu usuário não tem acesso à IA integrada do App Takeoff.",
    };
  }

  const settings = await getTakeoffAgentSettings(ctx);
  if (!settings.enabled) {
    return {
      ok: false as const,
      status: 403,
      code: "AGENT_DISABLED",
      message: "A IA integrada do App Takeoff está desativada nas configurações da empresa.",
    };
  }

  const now = Date.now();
  const month = agentMonthKey(now);

  // Resolve or auto-create a run row when the client sends `x-takeoff-run-id`.
  let run: Doc<"takeoffAgentRuns"> | null = null;
  if (args.runId) {
    const normalized = ctx.db.normalizeId("takeoffAgentRuns", args.runId);
    if (!normalized) {
      return {
        ok: false as const,
        status: 400,
        code: "INVALID_RUN_ID",
        message: "Identificador de execução inválido.",
      };
    }
    run = await ctx.db.get("takeoffAgentRuns", normalized);
    if (!run || run.userId !== user._id) {
      return {
        ok: false as const,
        status: 404,
        code: "RUN_NOT_FOUND",
        message: "Execução do agente não encontrada para este usuário.",
      };
    }
    if (run.status !== "running") {
      return {
        ok: false as const,
        status: 409,
        code: "RUN_CLOSED",
        message: "Esta execução do agente já foi encerrada.",
      };
    }
    if (run.month !== month) {
      return {
        ok: false as const,
        status: 409,
        code: "RUN_MONTH_EXPIRED",
        message:
          "Esta execução pertence ao mês anterior. Inicie uma nova mensagem no mês atual.",
      };
    }
    const turnLimit = resolveTakeoffAgentRunSettings(settings, run.passPhase).maxTurnsPerRun;
    if (run.turns + run.inFlightCalls >= turnLimit) {
      return {
        ok: false as const,
        status: 429,
        code: "TURN_LIMIT_REACHED",
        message: `Limite de ${turnLimit} turnos por execução atingido.`,
      };
    }
    if (run.inFlightCalls >= MAX_IN_FLIGHT_CALLS_PER_RUN) {
      return {
        ok: false as const,
        status: 429,
        code: "TOO_MANY_IN_FLIGHT",
        message: "Já existem chamadas da IA em andamento para esta execução.",
      };
    }
  }

  const usageRows = await listMonthlyUsageRows(ctx, month);
  const { company, mine } = summarizeMonthlySpend(usageRows, user._id);
  const companyEffective =
    company.costMicroUsd + company.inFlightCalls * IN_FLIGHT_RESERVATION_MICRO_USD;
  const userEffective =
    mine.costMicroUsd + mine.inFlightCalls * IN_FLIGHT_RESERVATION_MICRO_USD;

  if (
    settings.monthlyCompanyBudgetUsdCents > 0 &&
    companyEffective >= usdCentsToMicroUsd(settings.monthlyCompanyBudgetUsdCents)
  ) {
    return {
      ok: false as const,
      status: 429,
      code: "COMPANY_BUDGET_EXHAUSTED",
      message: `Orçamento mensal da empresa esgotado (${formatUsdFromCents(settings.monthlyCompanyBudgetUsdCents)}).`,
    };
  }

  if (
    settings.monthlyUserBudgetUsdCents > 0 &&
    userEffective >= usdCentsToMicroUsd(settings.monthlyUserBudgetUsdCents)
  ) {
    return {
      ok: false as const,
      status: 429,
      code: "USER_BUDGET_EXHAUSTED",
      message: `Seu orçamento mensal da IA foi atingido (${formatUsdFromCents(settings.monthlyUserBudgetUsdCents)}).`,
    };
  }

  let runId: Id<"takeoffAgentRuns">;
  let turn: number;
  if (run) {
    runId = run._id;
    turn = run.turns + run.inFlightCalls + 1;
    await ctx.db.patch("takeoffAgentRuns", run._id, {
      inFlightCalls: run.inFlightCalls + 1,
      updatedAt: now,
    });
    await bumpMonthlyUsage(ctx, {
      month,
      userId: user._id,
      now,
      delta: { inFlightCalls: 1 },
    });
  } else {
    turn = 1;
    runId = await ctx.db.insert("takeoffAgentRuns", {
      userId: user._id,
      month,
      takeoffExternalId: clipOpt(args.takeoffExternalId, 120),
      takeoffName: clipOpt(args.takeoffName, MAX_TAKEOFF_NAME_LEN),
      model: settings.model,
      effort: settings.effort,
      promptVersion: settings.promptVersion,
      status: "running",
      turns: 0,
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheCreationTokens: 0,
      costMicroUsd: 0,
      inFlightCalls: 1,
      startedAt: now,
      updatedAt: now,
    });
    await bumpMonthlyUsage(ctx, {
      month,
      userId: user._id,
      now,
      delta: { runs: 1, inFlightCalls: 1 },
    });
  }

  return {
    ok: true as const,
    runId,
    userId: user._id,
    month,
    turn,
    // what the proxy enforces and prices: the model and effort the run was
    // started with (a run created just above started with the company's)
    settings: run ? takeoffAgentSettingsForRun(settings, run) : settings,
  };
}

export const recordCallArgsValidator = v.object({
  runId: v.id("takeoffAgentRuns"),
  userId: v.id("users"),
  month: v.string(),
  turn: v.number(),
  model: v.string(),
  inputTokens: v.number(),
  outputTokens: v.number(),
  cacheReadTokens: v.number(),
  cacheCreationTokens: v.number(),
  requestBytes: v.number(),
  imageCount: v.number(),
  toolsCalled: v.array(v.string()),
  durationMs: v.number(),
  status: takeoffAgentCallStatus,
  stopReason: v.optional(v.string()),
  errorMessage: v.optional(v.string()),
});

export async function recordTakeoffAgentCall(
  ctx: MutationCtx,
  args: {
    runId: Id<"takeoffAgentRuns">;
    userId: Id<"users">;
    month: string;
    turn: number;
    model: string;
    inputTokens: number;
    outputTokens: number;
    cacheReadTokens: number;
    cacheCreationTokens: number;
    requestBytes: number;
    imageCount: number;
    toolsCalled: string[];
    durationMs: number;
    status: "ok" | "aborted" | "error";
    stopReason?: string;
    errorMessage?: string;
  }
): Promise<number> {
  const now = Date.now();
  const costMicroUsd = estimateAgentCallCostMicroUsd(args.model, {
    inputTokens: args.inputTokens,
    outputTokens: args.outputTokens,
    cacheReadTokens: args.cacheReadTokens,
    cacheCreationTokens: args.cacheCreationTokens,
  });

  await ctx.db.insert("takeoffAgentCalls", {
    runId: args.runId,
    userId: args.userId,
    month: args.month,
    turn: args.turn,
    model: args.model,
    inputTokens: args.inputTokens,
    outputTokens: args.outputTokens,
    cacheReadTokens: args.cacheReadTokens,
    cacheCreationTokens: args.cacheCreationTokens,
    costMicroUsd,
    requestBytes: Math.max(0, Math.floor(args.requestBytes)),
    imageCount: Math.max(0, Math.floor(args.imageCount)),
    toolsCalled: args.toolsCalled.slice(0, 50),
    durationMs: Math.max(0, Math.floor(args.durationMs)),
    status: args.status,
    stopReason: clipOpt(args.stopReason, 80),
    errorMessage: clipOpt(args.errorMessage, MAX_ERROR_MESSAGE_LEN),
    createdAt: now,
  });

  const run = await ctx.db.get("takeoffAgentRuns", args.runId);
  const inFlightDelta = run && run.inFlightCalls > 0 ? -1 : 0;
  if (run) {
    await ctx.db.patch("takeoffAgentRuns", run._id, {
      turns: run.turns + 1,
      inputTokens: run.inputTokens + args.inputTokens,
      outputTokens: run.outputTokens + args.outputTokens,
      cacheReadTokens: run.cacheReadTokens + args.cacheReadTokens,
      cacheCreationTokens: run.cacheCreationTokens + args.cacheCreationTokens,
      costMicroUsd: run.costMicroUsd + costMicroUsd,
      inFlightCalls: Math.max(0, run.inFlightCalls - 1),
      updatedAt: now,
    });
  }

  await bumpMonthlyUsage(ctx, {
    month: run?.month ?? args.month,
    userId: run?.userId ?? args.userId,
    now,
    delta: {
      turns: 1,
      inputTokens: args.inputTokens,
      outputTokens: args.outputTokens,
      cacheReadTokens: args.cacheReadTokens,
      cacheCreationTokens: args.cacheCreationTokens,
      costMicroUsd,
      inFlightCalls: inFlightDelta,
    },
  });

  return costMicroUsd;
}

export async function getTakeoffAgentDashboard(
  ctx: QueryCtx,
  monthArg: string | undefined,
  now: number
) {
  const month =
    monthArg && isValidAgentMonthKey(monthArg) ? monthArg : agentMonthKey(now);
  const [settingsDoc, settings, usageRows, recentRunDocs] = await Promise.all([
    getTakeoffSetting(ctx, "agent"),
    getTakeoffAgentSettings(ctx),
    listMonthlyUsageRows(ctx, month),
    listRecentMonthlyRuns(ctx, month),
  ]);

  const userNames = new Map<Id<"users">, string>();
  const resolveUserName = async (userId: Id<"users">): Promise<string> => {
    const cached = userNames.get(userId);
    if (cached !== undefined) return cached;
    const u = await ctx.db.get("users", userId);
    const name = u?.name ?? "Usuário removido";
    userNames.set(userId, name);
    return name;
  };

  let meta: { updatedAt: number; updatedBy: string | null } | null = null;
  if (settingsDoc) {
    const updatedBy = settingsDoc.updatedByUserId
      ? await resolveUserName(settingsDoc.updatedByUserId)
      : null;
    meta = { updatedAt: settingsDoc.updatedAt, updatedBy };
  }

  const totals = {
    runs: 0,
    turns: 0,
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheCreationTokens: 0,
    costMicroUsd: 0,
    acceptedCount: 0,
    editedCount: 0,
    rejectedCount: 0,
  };

  const byUser = await Promise.all(
    usageRows.map(async (row) => {
      const userName = await resolveUserName(row.userId);
      totals.runs += row.runs;
      totals.turns += row.turns;
      totals.inputTokens += row.inputTokens;
      totals.outputTokens += row.outputTokens;
      totals.cacheReadTokens += row.cacheReadTokens;
      totals.cacheCreationTokens += row.cacheCreationTokens;
      totals.costMicroUsd += row.costMicroUsd;
      totals.acceptedCount += row.acceptedCount;
      totals.editedCount += row.editedCount;
      totals.rejectedCount += row.rejectedCount;
      return {
        userId: row.userId,
        userName,
        runs: row.runs,
        turns: row.turns,
        inputTokens: row.inputTokens,
        outputTokens: row.outputTokens,
        cacheReadTokens: row.cacheReadTokens,
        costMicroUsd: row.costMicroUsd,
        acceptedCount: row.acceptedCount,
        editedCount: row.editedCount,
        rejectedCount: row.rejectedCount,
      };
    })
  );

  byUser.sort(
    (a, b) =>
      b.costMicroUsd - a.costMicroUsd ||
      a.userName.localeCompare(b.userName, "pt-BR")
  );

  const recentRunEntries = await Promise.all(
    recentRunDocs.map(async (run) => {
      const [userName, runCalls] = await Promise.all([
        resolveUserName(run.userId),
        ctx.db
          .query("takeoffAgentCalls")
          .withIndex("by_run", (q) => q.eq("runId", run._id))
          .order("desc")
          .take(MAX_RUN_DETAIL_CALLS),
      ]);
      const lastCall = runCalls.length > 0 ? runCalls[0]! : null;
      let peakOutputTokens: number | null = null;
      for (const call of runCalls) {
        if (peakOutputTokens === null || call.outputTokens > peakOutputTokens) {
          peakOutputTokens = call.outputTokens;
        }
      }
      const diagnostic = diagnoseTakeoffAgentRun({
        status: run.status,
        turns: run.turns,
        updatedAt: run.updatedAt,
        errorMessage: run.errorMessage ?? null,
        lastCall: lastCall
          ? {
              status: lastCall.status,
              stopReason: lastCall.stopReason ?? null,
              errorMessage: lastCall.errorMessage ?? null,
            }
          : null,
        now,
      });
      return {
        peakOutputTokens,
        summary: {
          id: run._id,
          userId: run.userId,
          userName,
          month: run.month,
          takeoffExternalId: run.takeoffExternalId ?? null,
          takeoffName: run.takeoffName ?? null,
          model: run.model,
          effort: run.effort,
          promptVersion: run.promptVersion,

          passPhase: run.passPhase ?? null,
          purpose: run.purpose ?? null,
          passUnit: run.passUnit ?? null,
          maxTurnsPerRun: resolveTakeoffAgentRunSettings(settings, run.passPhase)
            .maxTurnsPerRun,
          status: run.status,
          turns: run.turns,
          inputTokens: run.inputTokens,
          outputTokens: run.outputTokens,
          cacheReadTokens: run.cacheReadTokens,
          cacheCreationTokens: run.cacheCreationTokens,
          costMicroUsd: run.costMicroUsd,
          reviewStats: run.reviewStats ?? null,
          errorMessage: run.errorMessage ?? null,
          startedAt: run.startedAt,
          endedAt: run.endedAt ?? null,
          diagnostic,
          lastStopReason: lastCall?.stopReason ?? null,
          lastCallStatus: lastCall?.status ?? null,
          lastCallError: lastCall?.errorMessage ?? null,
          lastToolsCalled: lastCall?.toolsCalled ?? [],
          lastOutputTokens: lastCall ? lastCall.outputTokens : null,
          lastDurationMs: lastCall ? lastCall.durationMs : null,
        },
      };
    })
  );
  const recentRuns = recentRunEntries.map((entry) => entry.summary);

  const diagnostics = {
    totalRuns: recentRuns.length,
    issueRuns: 0,
    normal: 0,
    turnLimit: 0,
    maxTokens: 0,
    error: 0,
    refusal: 0,
    stalled: 0,
    aborted: 0,
    running: 0,
    emptyNoCalls: 0,
    unknown: 0,
    maxTurnsObserved: 0,
    maxOutputTokensObserved: 0,
    nearTurnLimitCount: 0,
    nearTokenLimitCount: 0,
  };

  const tokenNearThreshold = Math.max(1, Math.ceil(settings.maxTokensPerTurn * 0.9));

  const bumpDiagnostic = (code: TakeoffAgentDiagnosticCode) => {
    if (isTakeoffAgentDiagnosticIssue(code)) diagnostics.issueRuns += 1;
    switch (code) {
      case "normal":
        diagnostics.normal += 1;
        break;
      case "turn_limit":
        diagnostics.turnLimit += 1;
        break;
      case "max_tokens":
        diagnostics.maxTokens += 1;
        break;
      case "error":
        diagnostics.error += 1;
        break;
      case "refusal":
        diagnostics.refusal += 1;
        break;
      case "stalled":
        diagnostics.stalled += 1;
        break;
      case "aborted":
        diagnostics.aborted += 1;
        break;
      case "running":
        diagnostics.running += 1;
        break;
      case "empty_no_calls":
        diagnostics.emptyNoCalls += 1;
        break;
      case "unknown":
        diagnostics.unknown += 1;
        break;
    }
  };

  for (const { summary: run, peakOutputTokens } of recentRunEntries) {
    bumpDiagnostic(run.diagnostic);
    if (run.turns > diagnostics.maxTurnsObserved) {
      diagnostics.maxTurnsObserved = run.turns;
    }
    // each run against its own limit: a phase of the pass may have its own
    if (run.turns >= Math.max(1, Math.ceil(run.maxTurnsPerRun * 0.85))) {
      diagnostics.nearTurnLimitCount += 1;
    }
    if (peakOutputTokens !== null) {
      if (peakOutputTokens > diagnostics.maxOutputTokensObserved) {
        diagnostics.maxOutputTokensObserved = peakOutputTokens;
      }
      if (peakOutputTokens >= tokenNearThreshold) {
        diagnostics.nearTokenLimitCount += 1;
      }
    }
  }

  return {
    month,
    settings,
    meta,
    totals,
    diagnostics,
    byUser,
    recentRuns,
  };
}

export async function getTakeoffAgentRunDetail(
  ctx: QueryCtx,
  runId: Id<"takeoffAgentRuns">,
  now: number
) {
  const run = await ctx.db.get("takeoffAgentRuns", runId);
  if (!run) {
    throw new ConvexError({
      code: "RUN_NOT_FOUND",
      message: "Execução do agente não encontrada.",
    });
  }

  const [user, settings, callDocs, pass] = await Promise.all([
    ctx.db.get("users", run.userId),
    getTakeoffAgentSettings(ctx),
    ctx.db
      .query("takeoffAgentCalls")
      .withIndex("by_run", (q) => q.eq("runId", run._id))
      .order("asc")
      .take(MAX_RUN_DETAIL_CALLS),
    run.passId ? ctx.db.get("takeoffAgentPasses", run.passId) : null,
  ]);

  const runSettings = resolveTakeoffAgentRunSettings(settings, run.passPhase);
  const lastCall = callDocs.length > 0 ? callDocs[callDocs.length - 1] : null;
  const diagnostic = diagnoseTakeoffAgentRun({
    status: run.status,
    turns: run.turns,
    updatedAt: run.updatedAt,
    errorMessage: run.errorMessage ?? null,
    lastCall: lastCall
      ? {
          status: lastCall.status,
          stopReason: lastCall.stopReason ?? null,
          errorMessage: lastCall.errorMessage ?? null,
        }
      : null,
    now,
  });

  let peakOutputTokens = 0;
  let peakRequestBytes = 0;
  let totalImages = 0;
  let totalDurationMs = 0;
  let errorTurns = 0;
  const toolCountMap = new Map<string, number>();

  const calls = callDocs.map((c) => {
    if (c.outputTokens > peakOutputTokens) peakOutputTokens = c.outputTokens;
    if (c.requestBytes > peakRequestBytes) peakRequestBytes = c.requestBytes;
    totalImages += c.imageCount;
    totalDurationMs += c.durationMs;
    if (c.status === "error") errorTurns += 1;
    for (const tool of c.toolsCalled) {
      toolCountMap.set(tool, (toolCountMap.get(tool) ?? 0) + 1);
    }
    return {
      id: c._id,
      turn: c.turn,
      model: c.model,
      inputTokens: c.inputTokens,
      outputTokens: c.outputTokens,
      cacheReadTokens: c.cacheReadTokens,
      cacheCreationTokens: c.cacheCreationTokens,
      costMicroUsd: c.costMicroUsd,
      requestBytes: c.requestBytes,
      imageCount: c.imageCount,
      toolsCalled: c.toolsCalled,
      durationMs: c.durationMs,
      status: c.status,
      stopReason: c.stopReason ?? null,
      errorMessage: c.errorMessage ?? null,
      createdAt: c.createdAt,
    };
  });

  const toolCounts = [...toolCountMap.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));

  return {
    run: {
      id: run._id,
      userId: run.userId,
      userName: user?.name ?? "Usuário removido",
      month: run.month,
      takeoffExternalId: run.takeoffExternalId ?? null,
      takeoffName: run.takeoffName ?? null,
      model: run.model,
      effort: run.effort,
      promptVersion: run.promptVersion,

      passPhase: run.passPhase ?? null,
      purpose: run.purpose ?? null,
      passUnit: run.passUnit ?? null,
      maxTurnsPerRun: runSettings.maxTurnsPerRun,
      status: run.status,
      turns: run.turns,
      inputTokens: run.inputTokens,
      outputTokens: run.outputTokens,
      cacheReadTokens: run.cacheReadTokens,
      cacheCreationTokens: run.cacheCreationTokens,
      costMicroUsd: run.costMicroUsd,
      reviewStats: run.reviewStats ?? null,
      errorMessage: run.errorMessage ?? null,
      startedAt: run.startedAt,
      endedAt: run.endedAt ?? null,
      diagnostic,
      lastStopReason: lastCall?.stopReason ?? null,
      lastCallStatus: lastCall?.status ?? null,
      lastCallError: lastCall?.errorMessage ?? null,
      lastToolsCalled: lastCall?.toolsCalled ?? [],
      lastOutputTokens: lastCall ? lastCall.outputTokens : null,
      lastDurationMs: lastCall ? lastCall.durationMs : null,
    },
    passPlan: pass ? takeoffAgentPassPlanAudit(pass) : null,
    // the limits this run is measured against: its phase's, when it has one
    settings: {
      maxTurnsPerRun: runSettings.maxTurnsPerRun,
      maxTokensPerTurn: settings.maxTokensPerTurn,
      effort: runSettings.effort,
    },
    metrics: {
      peakOutputTokens,
      peakRequestBytes,
      totalImages,
      totalDurationMs,
      errorTurns,
      toolCounts,
    },
    calls,
  };
}
