import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  DEFAULT_TAKEOFF_AGENT_SETTINGS,
  estimateAgentCallCostMicroUsd,
} from "@rlpapp/shared/takeoff/agentModels";
import { api, internal } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { setup, withUser } from "./helpers";

/**
 * Model, effort and turn limit per phase of the pass ("Por fase da passada"):
 * what the dashboard may publish, what a run of a phase starts with, and what
 * the proxy then sends upstream and prices.
 */
describe("takeoffAgent per-phase settings", () => {
  const originalKey = process.env.ANTHROPIC_API_KEY;

  beforeEach(() => {
    process.env.ANTHROPIC_API_KEY = "sk-ant-test-key";
  });

  afterEach(() => {
    vi.restoreAllMocks();
    if (originalKey === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = originalKey;
  });

  const company = {
    ...DEFAULT_TAKEOFF_AGENT_SETTINGS,
    enabled: true,
    model: "claude-opus-5-5",
    effort: "high" as const,
    maxTurnsPerRun: 5,
    maxTokensPerTurn: 4096,
  };

  async function seed() {
    const t = setup();
    const asAdmin = await withUser(t, { clerkId: "admin_1", name: "Admin", roles: ["admin"] });
    const asAna = await withUser(t, { clerkId: "est_1", name: "Ana", roles: ["takeoff"] });
    const anaId = await t.run(async (ctx) => {
      const ana = await ctx.db
        .query("users")
        .withIndex("by_clerkId", (q) => q.eq("clerkId", "est_1"))
        .unique();
      return ana!._id;
    });
    /** A pass of Ana's, as `takeoffAgentPass.startPass` leaves it (no workflow needed here). */
    const passId: Id<"takeoffAgentPasses"> = await t.run((ctx) =>
      ctx.db.insert("takeoffAgentPasses", {
        userId: anaId,
        takeoffExternalId: "proj-lorena",
        status: "running",
        attempts: {},
        runs: 0,
        startedAt: Date.now(),
        updatedAt: Date.now(),
      })
    );
    return { t, asAdmin, asAna, passId };
  }

  /** The upstream answers one small turn; returns what the proxy forwarded. */
  function mockUpstream() {
    const forwarded: Record<string, unknown>[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
      forwarded.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
      return new Response(
        JSON.stringify({
          id: "msg_1",
          type: "message",
          role: "assistant",
          stop_reason: "end_turn",
          content: [{ type: "text", text: "ok" }],
          usage: { input_tokens: 1000, output_tokens: 200 },
        }),
        { status: 200, headers: { "content-type": "application/json; charset=utf-8" } }
      );
    });
    return forwarded;
  }

  const turnBody = JSON.stringify({ stream: false, messages: [{ role: "user", content: "Oi" }] });

  test("saveSettings checks each phase against the same lists and ranges as the company's values", async () => {
    const { t, asAdmin } = await seed();
    const save = (phaseOverrides: Record<string, unknown>) =>
      asAdmin.mutation(api.takeoffAgent.saveSettings, {
        ...company,
        phaseOverrides: phaseOverrides as never,
      });

    await expect(save({ reading: { model: "gpt-5" } })).rejects.toThrow(
      "Fase Leitura: modelo desconhecido (gpt-5)"
    );
    await expect(save({ marking: { maxTurnsPerRun: 0 } })).rejects.toThrow(
      "Fase Marcação: o máximo de turnos deve ficar entre 1 e 200"
    );
    await expect(save({ checking: { maxTurnsPerRun: 201 } })).rejects.toThrow("Fase Conferência");
    await expect(save({ planning: { maxTurnsPerRun: Number.NaN } })).rejects.toThrow(
      "Fase Plano: informe um número válido"
    );
    // not one of the efforts, not one of the phases: the argument validator refuses
    await expect(save({ planning: { effort: "extreme" } })).rejects.toThrow();
    await expect(save({ review: { effort: "low" } })).rejects.toThrow();
    // nothing was stored by the refused attempts
    expect(await t.run((ctx) => ctx.db.query("takeoffSettings").collect())).toHaveLength(0);

    await save({
      reading: { model: " claude-haiku-5-5 ", effort: "low", maxTurnsPerRun: 39.6 },
      planning: {},
      marking: { maxTurnsPerRun: 120 },
    });
    const dash = await asAdmin.query(api.takeoffAgent.getDashboard, { now: Date.now() });
    expect(dash.settings.phaseOverrides).toEqual({
      reading: { model: "claude-haiku-5-5", effort: "low", maxTurnsPerRun: 40 },
      marking: { maxTurnsPerRun: 120 },
    });
    // the company's own values are untouched
    expect(dash.settings).toMatchObject({ model: "claude-opus-5-5", effort: "high", maxTurnsPerRun: 5 });

    const logs = await t.run((ctx) => ctx.db.query("auditLogs").collect());
    expect(logs.map((l) => [l.action, l.tableName, l.details])).toEqual([
      [
        "create",
        "takeoffSettings",
        "ativada · claude-opus-5-5 (high) · 2 fases com ajuste próprio",
      ],
    ]);
  });

  test("a company that sets nothing stores nothing, and every phase runs as before", async () => {
    const { t, asAdmin, asAna, passId } = await seed();
    await asAdmin.mutation(api.takeoffAgent.saveSettings, {
      ...company,
      phaseOverrides: { reading: {}, checking: {} },
    });
    const stored = await t.run((ctx) => ctx.db.query("takeoffSettings").collect());
    expect(stored).toHaveLength(1);
    expect("phaseOverrides" in stored[0]!).toBe(false);
    const dash = await asAdmin.query(api.takeoffAgent.getDashboard, { now: Date.now() });
    expect(dash.settings.phaseOverrides).toBeUndefined();

    const expected = {
      model: "claude-opus-5-5",
      effort: "high",
      maxTurnsPerRun: 5,
      maxTokensPerTurn: 4096,
    };
    expect(await asAna.mutation(api.takeoffAgent.startRun, {})).toMatchObject(expected);
    for (const passPhase of ["reading", "planning", "marking", "checking"] as const) {
      const run = await asAna.mutation(api.takeoffAgent.startRun, { passId, passPhase });
      expect(run).toMatchObject(expected);
      const row = await t.run((ctx) => ctx.db.get("takeoffAgentRuns", run.runId));
      expect(row).toMatchObject({ model: "claude-opus-5-5", effort: "high", passId, passPhase });
    }
  });

  test("startRun gives a phase its model, effort and turn limit, and leaves the free chat alone", async () => {
    const { t, asAdmin, asAna, passId } = await seed();
    await asAdmin.mutation(api.takeoffAgent.saveSettings, {
      ...company,
      phaseOverrides: {
        reading: { model: "claude-haiku-5-5", effort: "low", maxTurnsPerRun: 40 },
        marking: { maxTurnsPerRun: 120 },
      },
    });

    const reading = await asAna.mutation(api.takeoffAgent.startRun, {
      passId,
      passPhase: "reading",
    });
    expect(reading).toMatchObject({
      model: "claude-haiku-5-5",
      effort: "low",
      maxTurnsPerRun: 40,
      maxTokensPerTurn: 4096,
    });
    expect(await t.run((ctx) => ctx.db.get("takeoffAgentRuns", reading.runId))).toMatchObject({
      model: "claude-haiku-5-5",
      effort: "low",
      passId,
      passPhase: "reading",
    });

    // a phase that sets only the turn limit keeps the company's model and effort
    expect(
      await asAna.mutation(api.takeoffAgent.startRun, { passId, passPhase: "marking" })
    ).toMatchObject({ model: "claude-opus-5-5", effort: "high", maxTurnsPerRun: 120 });
    // a phase that sets nothing
    expect(
      await asAna.mutation(api.takeoffAgent.startRun, { passId, passPhase: "planning" })
    ).toMatchObject({ model: "claude-opus-5-5", effort: "high", maxTurnsPerRun: 5 });

    // free chat: no phase, the company's values
    const chat = await asAna.mutation(api.takeoffAgent.startRun, { takeoffName: "Obra Lorena" });
    expect(chat).toMatchObject({ model: "claude-opus-5-5", effort: "high", maxTurnsPerRun: 5 });
    const chatRow = await t.run((ctx) => ctx.db.get("takeoffAgentRuns", chat.runId));
    expect(chatRow).toMatchObject({ model: "claude-opus-5-5", effort: "high" });
    expect(chatRow?.passPhase).toBeUndefined();
  });

  test("the proxy sends and prices the model of the run's phase, and the ledger adds up", async () => {
    const { t, asAdmin, asAna, passId } = await seed();
    await asAdmin.mutation(api.takeoffAgent.saveSettings, {
      ...company,
      phaseOverrides: { reading: { model: "claude-haiku-5-5", effort: "low" } },
    });
    const forwarded = mockUpstream();

    const reading = await asAna.mutation(api.takeoffAgent.startRun, {
      passId,
      passPhase: "reading",
    });
    const chat = await asAna.mutation(api.takeoffAgent.startRun, {});

    const readingRes = await asAna.fetch("/takeoff/agent/messages", {
      method: "POST",
      headers: { "x-takeoff-run-id": reading.runId },
      body: turnBody,
    });
    expect(readingRes.status).toBe(200);
    expect(readingRes.headers.get("x-takeoff-agent-model")).toBe("claude-haiku-5-5");
    expect(readingRes.headers.get("x-takeoff-agent-effort")).toBe("low");

    const chatRes = await asAna.fetch("/takeoff/agent/messages", {
      method: "POST",
      headers: { "x-takeoff-run-id": chat.runId },
      body: turnBody,
    });
    expect(chatRes.status).toBe(200);
    expect(chatRes.headers.get("x-takeoff-agent-model")).toBe("claude-opus-5-5");

    expect(forwarded.map((b) => [b.model, b.output_config, b.max_tokens])).toEqual([
      ["claude-haiku-5-5", { effort: "low" }, 4096],
      ["claude-opus-5-5", { effort: "high" }, 4096],
    ]);

    const usage = { inputTokens: 1000, outputTokens: 200 };
    const haikuCost = estimateAgentCallCostMicroUsd("claude-haiku-5-5", usage);
    const opusCost = estimateAgentCallCostMicroUsd("claude-opus-5-5", usage);
    expect(haikuCost).not.toBe(opusCost);

    const calls = await t.run((ctx) => ctx.db.query("takeoffAgentCalls").collect());
    expect(calls.map((c) => [c.runId, c.model, c.costMicroUsd])).toEqual([
      [reading.runId, "claude-haiku-5-5", haikuCost],
      [chat.runId, "claude-opus-5-5", opusCost],
    ]);

    // the month's total is the sum of what each model cost
    const dash = await asAdmin.query(api.takeoffAgent.getDashboard, { now: Date.now() });
    expect(dash.totals.costMicroUsd).toBe(haikuCost + opusCost);
    const byId = new Map(dash.recentRuns.map((r) => [r.id, r]));
    expect(byId.get(reading.runId)).toMatchObject({
      model: "claude-haiku-5-5",
      effort: "low",
      passPhase: "reading",
      costMicroUsd: haikuCost,
    });
    expect(byId.get(chat.runId)).toMatchObject({
      model: "claude-opus-5-5",
      effort: "high",
      passPhase: null,
      costMicroUsd: opusCost,
    });
  });

  test("a run keeps the model and effort it started with when the settings change under it", async () => {
    const { t, asAdmin, asAna, passId } = await seed();
    await asAdmin.mutation(api.takeoffAgent.saveSettings, {
      ...company,
      phaseOverrides: { reading: { model: "claude-haiku-5-5", effort: "low" } },
    });
    const forwarded = mockUpstream();
    const reading = await asAna.mutation(api.takeoffAgent.startRun, {
      passId,
      passPhase: "reading",
    });

    // the company moves everything to Sonnet and drops the override mid-run
    await asAdmin.mutation(api.takeoffAgent.saveSettings, {
      ...company,
      model: "claude-sonnet-5-5",
      effort: "medium",
    });
    const res = await asAna.fetch("/takeoff/agent/messages", {
      method: "POST",
      headers: { "x-takeoff-run-id": reading.runId },
      body: turnBody,
    });
    expect(res.status).toBe(200);
    expect(forwarded[0]).toMatchObject({
      model: "claude-haiku-5-5",
      output_config: { effort: "low" },
    });
    const calls = await t.run((ctx) => ctx.db.query("takeoffAgentCalls").collect());
    expect(calls[0]!.model).toBe("claude-haiku-5-5");

    // the next run of the phase starts with the new settings
    expect(
      await asAna.mutation(api.takeoffAgent.startRun, { passId, passPhase: "reading" })
    ).toMatchObject({ model: "claude-sonnet-5-5", effort: "medium" });

    // the kill switch still stops a run under way
    await asAdmin.mutation(api.takeoffAgent.saveSettings, { ...company, enabled: false });
    const stopped = await asAna.fetch("/takeoff/agent/messages", {
      method: "POST",
      headers: { "x-takeoff-run-id": reading.runId },
      body: turnBody,
    });
    expect(stopped.status).toBe(403);
  });

  test("the turn limit of a phase is enforced on its runs and shown with them", async () => {
    const { asAdmin, asAna, passId } = await seed();
    await asAdmin.mutation(api.takeoffAgent.saveSettings, {
      ...company,
      maxTurnsPerRun: 2,
      phaseOverrides: { checking: { maxTurnsPerRun: 1 }, marking: { maxTurnsPerRun: 3 } },
    });
    const authorize = (runId: Id<"takeoffAgentRuns">) =>
      asAna.mutation(internal.takeoffAgent.authorizeTurn, { runId });

    // checking: 1 turn, below the company's 2
    const checking = await asAna.mutation(api.takeoffAgent.startRun, {
      passId,
      passPhase: "checking",
    });
    const first = await authorize(checking.runId);
    expect(first.ok).toBe(true);
    if (first.ok) expect(first.settings.maxTurnsPerRun).toBe(1);
    const second = await authorize(checking.runId);
    expect(second).toMatchObject({
      ok: false,
      code: "TURN_LIMIT_REACHED",
      message: "Limite de 1 turnos por execução atingido.",
    });

    // marking: 3 turns, above the company's 2 (two may be in flight at once)
    const marking = await asAna.mutation(api.takeoffAgent.startRun, {
      passId,
      passPhase: "marking",
    });
    expect((await authorize(marking.runId)).ok).toBe(true);
    expect((await authorize(marking.runId)).ok).toBe(true);
    expect(await authorize(marking.runId)).toMatchObject({ ok: false, code: "TOO_MANY_IN_FLIGHT" });

    // free chat: the company's 2
    const chat = await asAna.mutation(api.takeoffAgent.startRun, {});
    const chatFirst = await authorize(chat.runId);
    expect(chatFirst.ok).toBe(true);
    if (chatFirst.ok) expect(chatFirst.settings.maxTurnsPerRun).toBe(2);

    // the dashboard measures each run against its own limit
    const now = Date.now();
    const dash = await asAdmin.query(api.takeoffAgent.getDashboard, { now });
    const byId = new Map(dash.recentRuns.map((r) => [r.id, r]));
    expect(byId.get(checking.runId)?.maxTurnsPerRun).toBe(1);
    expect(byId.get(marking.runId)?.maxTurnsPerRun).toBe(3);
    expect(byId.get(chat.runId)?.maxTurnsPerRun).toBe(2);

    const detail = await asAdmin.query(api.takeoffAgent.getRunDetail, {
      runId: marking.runId,
      now,
    });
    expect(detail.run).toMatchObject({ passPhase: "marking", maxTurnsPerRun: 3 });
    expect(detail.settings).toMatchObject({ maxTurnsPerRun: 3, maxTokensPerTurn: 4096 });
  });
});
