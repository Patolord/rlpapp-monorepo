import { ConvexError, v } from "convex/values";
import {
  agentMonthKey,
  formatUsdFromCents,
  usdCentsToMicroUsd,
} from "@rlpapp/shared/takeoff/agentModels";
import { resolveTakeoffAgentRunSettings } from "@rlpapp/shared/takeoff/agentPhaseSettings";
import { SERVER_READING_MAX_ATTEMPTS } from "@rlpapp/shared/takeoff/agentServerReading";
import { internal } from "../../_generated/api";
import type { Doc, Id } from "../../_generated/dataModel";
import { type ActionCtx, env, type MutationCtx } from "../../_generated/server";
import { hasPermission } from "../../lib/rbac";
import { takeoffAgentPageExtraction, takeoffAgentPageTile } from "../../schema/procurement";
import {
  bumpMonthlyUsage,
  getTakeoffAgentSettings,
  IN_FLIGHT_RESERVATION_MICRO_USD,
  listMonthlyUsageRows,
  recordCallArgsValidator,
  recordTakeoffAgentCall,
  startTakeoffAgentRun,
  summarizeMonthlySpend,
  takeoffAgentSettingsValidator,
} from "./takeoffAgent";
import { isActivePass } from "./takeoffAgentPass";
import { takeoffAgentSettingsForRun } from "./takeoffAgentPhaseSettings";
import { extractUsageFromJsonResponse, sanitizeAnthropicRequestBody } from "./takeoffAgentPolicy";
import { endTakeoffAgentReading, pagesOfTakeoffAgentPass } from "./takeoffAgentReading";
import {
  buildReadingRequest,
  bytesToBase64,
  interpretReadingResponse,
  type ReadingCallOutcome,
  type ReadingTileInput,
} from "./takeoffAgentReadingPrompt";

/**
 * The model calls of the reading phase run on the server, and their ledger.
 *
 * A reading is one run (`takeoffAgentRuns`, filed under the pass with phase
 * "reading") and each call to the model is one `takeoffAgentCalls` of it,
 * priced like any call of the agent, so it counts against the company's and
 * the user's monthly budgets and shows on the dashboard like a phase run in
 * the browser. Nothing is called without leave: the kill switch, the budgets
 * and the user's access are checked before the reading starts (`begin`) and
 * again before each call (`authorize`), with the messages the proxy gives.
 * The turn limit of the reading phase bounds the calls of the whole reading,
 * retries included.
 */

const ANTHROPIC_BASE_URL = "https://api.anthropic.com";
const ANTHROPIC_VERSION = "2023-06-01";
/** One call may take this long: well inside what an action may run. */
const CALL_TIMEOUT_MS = 8 * 60 * 1000;
const NO_API_KEY = "A chave da Anthropic (ANTHROPIC_API_KEY) não está configurada no servidor.";
const NO_ACCESS = "Seu usuário não tem acesso à IA integrada do App Takeoff.";
const AGENT_DISABLED =
  "A IA integrada do App Takeoff está desativada nas configurações da empresa.";

export const readingOutcomeValidator = v.union(
  v.literal("done"),
  v.literal("retry"),
  v.literal("failed")
);
export type ReadingOutcome = "done" | "retry" | "failed";

export const readingCallAuthorizationValidator = v.union(
  v.object({
    ok: v.literal(true),
    runId: v.id("takeoffAgentRuns"),
    userId: v.id("users"),
    month: v.string(),
    turn: v.number(),
    /** What the call is held to: the run's model and effort, the company's output limit. */
    settings: takeoffAgentSettingsValidator,
    page: v.object({
      drawingName: v.string(),
      page: v.number(),
      width: v.number(),
      height: v.number(),
      text: v.string(),
      tiles: v.array(takeoffAgentPageTile),
    }),
  }),
  /** No call: the page was read already, or it is given up on. */
  v.object({ ok: v.literal(false), outcome: v.union(v.literal("done"), v.literal("failed")) })
);

const callOutcomeValidator = v.union(
  v.object({ kind: v.literal("done"), extraction: takeoffAgentPageExtraction }),
  v.object({ kind: v.literal("retry"), error: v.string() }),
  v.object({ kind: v.literal("failed"), error: v.string() })
);

export const recordReadingCallArgsValidator = v.object({
  ...recordCallArgsValidator.fields,
  pageId: v.id("takeoffAgentPassPages"),
  outcome: callOutcomeValidator,
});

/**
 * Start the reading: the same gate a phase run in the browser passes
 * (`startTakeoffAgentRun`: kill switch and monthly budgets) plus the user's
 * access, and the run the calls are filed under. Refused, the reading is
 * closed with the reason and no page comes back, so nothing is called.
 */
export async function beginTakeoffAgentReading(
  ctx: MutationCtx,
  passId: Id<"takeoffAgentPasses">
): Promise<Id<"takeoffAgentPassPages">[]> {
  const pass = await ctx.db.get("takeoffAgentPasses", passId);
  if (!pass || !isActivePass(pass) || pass.reading?.status !== "running") return [];
  const user = await ctx.db.get("users", pass.userId);
  let runId: Id<"takeoffAgentRuns"> | null = null;
  let refusal: string | null = null;
  if (!user || !user.isActive || !hasPermission(user, "takeoff.agente")) {
    refusal = NO_ACCESS;
  } else if (!(await getTakeoffAgentSettings(ctx)).serverReading) {
    refusal = "A leitura no servidor foi desativada nas configurações da empresa.";
  } else {
    try {
      // it refuses before it writes anything, so catching the refusal leaves nothing behind
      const run = await startTakeoffAgentRun(ctx, user, {
        takeoffExternalId: pass.takeoffExternalId,
        takeoffName: pass.takeoffName,
        passId,
        passPhase: "reading",
      });
      runId = run.runId;
    } catch (error) {
      if (!(error instanceof ConvexError)) throw error;
      const data = error.data as { message?: unknown } | null;
      refusal =
        typeof data?.message === "string" ? data.message : "A IA integrada recusou a leitura.";
    }
  }
  if (refusal || !runId) {
    await endTakeoffAgentReading(ctx, pass, refusal ?? undefined);
    return [];
  }
  await ctx.db.patch("takeoffAgentPasses", passId, {
    reading: { ...pass.reading, runId },
    updatedAt: Date.now(),
  });
  return (await pagesOfTakeoffAgentPass(ctx, passId)).map((p) => p._id);
}

/**
 * Give a page up without a call. `fatal` is a reason that holds for every
 * page (the kill switch, a budget): the reading keeps the first one, for the
 * editor to show.
 */
export async function failTakeoffAgentReadingPage(
  ctx: MutationCtx,
  pageId: Id<"takeoffAgentPassPages">,
  error: string,
  fatal: boolean
): Promise<void> {
  const page = await ctx.db.get("takeoffAgentPassPages", pageId);
  if (!page) return;
  const now = Date.now();
  if (page.status === "pending") {
    await ctx.db.patch("takeoffAgentPassPages", pageId, {
      status: "failed",
      error: error.slice(0, 300),
      updatedAt: now,
    });
  }
  if (!fatal) return;
  const pass = await ctx.db.get("takeoffAgentPasses", page.passId);
  if (pass?.reading && !pass.reading.message) {
    await ctx.db.patch("takeoffAgentPasses", pass._id, {
      reading: { ...pass.reading, message: error.slice(0, 300) },
    });
  }
}

/**
 * Leave for one call to the model for a page, checked in one transaction: the
 * pass still reads, the page still waits and has calls left, the user still
 * has access, the agent is on, the reading has turns left and neither monthly
 * budget is spent (counting a reservation per call in flight, as the proxy
 * does). Granted, the call is counted as in flight until it is recorded.
 */
export async function authorizeTakeoffAgentReadingCall(
  ctx: MutationCtx,
  pageId: Id<"takeoffAgentPassPages">
) {
  const refuse = async (error: string, fatal = false) => {
    await failTakeoffAgentReadingPage(ctx, pageId, error, fatal);
    return { ok: false as const, outcome: "failed" as const };
  };
  const page = await ctx.db.get("takeoffAgentPassPages", pageId);
  if (!page) return { ok: false as const, outcome: "failed" as const };
  if (page.status !== "pending") {
    return { ok: false as const, outcome: page.status === "done" ? "done" : "failed" } as const;
  }
  const pass = await ctx.db.get("takeoffAgentPasses", page.passId);
  const runId = pass?.reading?.runId;
  if (!pass || !isActivePass(pass) || pass.reading?.status !== "running" || !runId) {
    return await refuse("A passada foi encerrada antes de esta página ser lida.");
  }
  if (!page.stored || page.tiles.length === 0) {
    return await refuse("As imagens desta página não estão mais no servidor.");
  }
  if (page.attempts >= SERVER_READING_MAX_ATTEMPTS) {
    return await refuse(page.error ?? "A leitura desta página falhou.");
  }
  const user = await ctx.db.get("users", pass.userId);
  if (!user || !user.isActive || !hasPermission(user, "takeoff.agente")) {
    return await refuse(NO_ACCESS, true);
  }
  const settings = await getTakeoffAgentSettings(ctx);
  if (!settings.enabled) return await refuse(AGENT_DISABLED, true);

  const run = await ctx.db.get("takeoffAgentRuns", runId);
  if (!run || run.status !== "running") {
    return await refuse("A leitura no servidor já foi encerrada.");
  }
  const now = Date.now();
  const month = agentMonthKey(now);
  if (run.month !== month) {
    return await refuse(
      "Esta execução pertence ao mês anterior. Inicie uma nova mensagem no mês atual.",
      true
    );
  }
  const turnLimit = resolveTakeoffAgentRunSettings(settings, "reading").maxTurnsPerRun;
  if (run.turns + run.inFlightCalls >= turnLimit) {
    return await refuse(`Limite de ${turnLimit} turnos por execução atingido.`, true);
  }
  const usage = summarizeMonthlySpend(await listMonthlyUsageRows(ctx, month), user._id);
  const spent = (of: { costMicroUsd: number; inFlightCalls: number }) =>
    of.costMicroUsd + of.inFlightCalls * IN_FLIGHT_RESERVATION_MICRO_USD;
  if (
    settings.monthlyCompanyBudgetUsdCents > 0 &&
    spent(usage.company) >= usdCentsToMicroUsd(settings.monthlyCompanyBudgetUsdCents)
  ) {
    return await refuse(
      `Orçamento mensal da empresa esgotado (${formatUsdFromCents(settings.monthlyCompanyBudgetUsdCents)}).`,
      true
    );
  }
  if (
    settings.monthlyUserBudgetUsdCents > 0 &&
    spent(usage.mine) >= usdCentsToMicroUsd(settings.monthlyUserBudgetUsdCents)
  ) {
    return await refuse(
      `Seu orçamento mensal da IA foi atingido (${formatUsdFromCents(settings.monthlyUserBudgetUsdCents)}).`,
      true
    );
  }

  await ctx.db.patch("takeoffAgentRuns", run._id, {
    inFlightCalls: run.inFlightCalls + 1,
    updatedAt: now,
  });
  await bumpMonthlyUsage(ctx, { month, userId: user._id, now, delta: { inFlightCalls: 1 } });
  await ctx.db.patch("takeoffAgentPassPages", pageId, {
    attempts: page.attempts + 1,
    updatedAt: now,
  });
  return {
    ok: true as const,
    runId: run._id,
    userId: user._id,
    month,
    turn: run.turns + run.inFlightCalls + 1,
    settings: takeoffAgentSettingsForRun(settings, run),
    page: {
      drawingName: page.drawingName,
      page: page.page,
      width: page.width,
      height: page.height,
      text: page.text,
      tiles: page.tiles,
    },
  };
}

/**
 * One call ended: its ledger row (tokens, cost, the reservation released) and
 * what it means for the page. A page that asked for another call and has none
 * left is given up on. Returns what the workflow does next with the page.
 */
export async function recordTakeoffAgentReadingCall(
  ctx: MutationCtx,
  args: Parameters<typeof recordTakeoffAgentCall>[1] & {
    pageId: Id<"takeoffAgentPassPages">;
    outcome: ReadingCallOutcome;
  }
): Promise<ReadingOutcome> {
  const { pageId, outcome, ...call } = args;
  await recordTakeoffAgentCall(ctx, call);
  const page = await ctx.db.get("takeoffAgentPassPages", pageId);
  if (!page || page.status !== "pending") return page?.status === "done" ? "done" : "failed";
  const now = Date.now();
  if (outcome.kind === "done") {
    await ctx.db.patch("takeoffAgentPassPages", pageId, {
      status: "done",
      extraction: outcome.extraction,
      error: undefined,
      updatedAt: now,
    });
    return "done";
  }
  const last = outcome.kind === "failed" || page.attempts >= SERVER_READING_MAX_ATTEMPTS;
  await ctx.db.patch("takeoffAgentPassPages", pageId, {
    ...(last ? { status: "failed" as const } : {}),
    error: outcome.error.slice(0, 300),
    updatedAt: now,
  });
  return last ? "failed" : "retry";
}

/** Every page was read or given up on: close the reading. */
export async function finishTakeoffAgentReading(
  ctx: MutationCtx,
  passId: Id<"takeoffAgentPasses">
): Promise<void> {
  const pass = await ctx.db.get("takeoffAgentPasses", passId);
  if (!pass || pass.reading?.status !== "running") return;
  await endTakeoffAgentReading(ctx, pass);
}

type Authorization =
  | {
      ok: true;
      runId: Id<"takeoffAgentRuns">;
      userId: Id<"users">;
      month: string;
      turn: number;
      settings: Parameters<typeof sanitizeAnthropicRequestBody>[1];
      page: {
        drawingName: string;
        page: number;
        width: number;
        height: number;
        text: string;
        tiles: Doc<"takeoffAgentPassPages">["tiles"];
      };
    }
  | { ok: false; outcome: "done" | "failed" };

/**
 * One call to the model for one page: the pictures from storage, the page
 * text and the fixed prompt go to the Messages API over `fetch`, as the proxy
 * calls it, and the answer comes back through the extraction tool. Whatever
 * happens after the call was authorized is recorded, so the reservation is
 * always released: an answer, an HTTP error, a timeout, a missing picture.
 */
export async function readTakeoffAgentPage(
  ctx: ActionCtx,
  pageId: Id<"takeoffAgentPassPages">
): Promise<ReadingOutcome> {
  const apiKey = env.ANTHROPIC_API_KEY?.trim();
  if (!apiKey) {
    await ctx.runMutation(internal.takeoffAgentReading.failPage, {
      pageId,
      error: NO_API_KEY,
      fatal: true,
    });
    return "failed";
  }
  const auth: Authorization = await ctx.runMutation(internal.takeoffAgentReading.authorizeCall, {
    pageId,
  });
  if (!auth.ok) return auth.outcome;

  const startedAt = Date.now();
  let requestBytes = 0;
  interface CallEnd {
    status: "ok" | "error";
    outcome: ReadingCallOutcome;
    errorMessage?: string;
    usage?: ReturnType<typeof extractUsageFromJsonResponse>;
  }
  const failed = (error: string): CallEnd => ({
    status: "error",
    errorMessage: error,
    outcome: { kind: "failed", error },
  });

  const call = async (): Promise<CallEnd> => {
    const tiles: ReadingTileInput[] = [];
    for (const tile of auth.page.tiles) {
      const blob = await ctx.storage.get(tile.storageId);
      if (!blob) return failed("As imagens desta página não estão mais no servidor.");
      tiles.push({
        region: tile.region,
        mediaType: blob.type || "image/webp",
        data: bytesToBase64(new Uint8Array(await blob.arrayBuffer())),
      });
    }
    const sanitized = sanitizeAnthropicRequestBody(
      buildReadingRequest(auth.page, tiles),
      auth.settings
    );
    if (!sanitized.ok) return failed(sanitized.message);
    const body = JSON.stringify(sanitized.body);
    requestBytes = body.length;
    const base = (env.ANTHROPIC_BASE_URL?.trim() || ANTHROPIC_BASE_URL).replace(/\/+$/, "");
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), CALL_TIMEOUT_MS);
    let status: number;
    let raw: string;
    try {
      const response = await fetch(`${base}/v1/messages`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-api-key": apiKey,
          "anthropic-version": ANTHROPIC_VERSION,
        },
        body,
        signal: controller.signal,
      });
      status = response.status;
      raw = await response.text();
    } finally {
      clearTimeout(timer);
    }
    let parsed: unknown = null;
    try {
      parsed = JSON.parse(raw);
    } catch {
      // not JSON: an error page of a gateway, read below by its status
    }
    const outcome = interpretReadingResponse(status, parsed, {
      w: auth.page.width,
      h: auth.page.height,
    });
    const errorMessage =
      status !== 200
        ? `Anthropic HTTP ${status}: ${raw.slice(0, 300)}`
        : outcome.kind === "done"
          ? undefined
          : outcome.error;
    return {
      status: status === 200 ? "ok" : "error",
      usage: extractUsageFromJsonResponse(parsed),
      outcome,
      ...(errorMessage ? { errorMessage } : {}),
    };
  };

  let end: CallEnd;
  try {
    end = await call();
  } catch (error) {
    // the network failed or the call ran out of time: worth another call
    end = {
      status: "error",
      errorMessage: error instanceof Error ? error.message : String(error),
      outcome: { kind: "retry", error: "A chamada ao modelo falhou ou passou do tempo." },
    };
  }
  return await ctx.runMutation(internal.takeoffAgentReading.recordCall, {
    pageId,
    runId: auth.runId,
    userId: auth.userId,
    month: auth.month,
    turn: auth.turn,
    model: auth.settings.model,
    inputTokens: end.usage?.inputTokens ?? 0,
    outputTokens: end.usage?.outputTokens ?? 0,
    cacheReadTokens: end.usage?.cacheReadTokens ?? 0,
    cacheCreationTokens: end.usage?.cacheCreationTokens ?? 0,
    requestBytes,
    imageCount: auth.page.tiles.length,
    toolsCalled: end.usage?.toolsCalled ?? [],
    durationMs: Date.now() - startedAt,
    status: end.status,
    ...(end.usage?.stopReason ? { stopReason: end.usage.stopReason } : {}),
    ...(end.errorMessage ? { errorMessage: end.errorMessage } : {}),
    outcome: end.outcome,
  });
}
