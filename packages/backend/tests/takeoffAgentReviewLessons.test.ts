import { describe, expect, test } from "vitest";
import { DEFAULT_TAKEOFF_AGENT_SETTINGS } from "@rlpapp/shared/takeoff/agentModels";
import { api } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { setup, withUser } from "./helpers";

/**
 * The lessons of a review ("Lições da revisão"): the run the editor starts
 * outside the pass is tagged on the ledger so the dashboard tells it apart,
 * and the company setting that lets the editor start it by itself.
 */
describe("takeoffAgent: lessons of a review", () => {
  const company = {
    ...DEFAULT_TAKEOFF_AGENT_SETTINGS,
    enabled: true,
    model: "claude-opus-5-5",
    effort: "high" as const,
    maxTurnsPerRun: 30,
    maxTokensPerTurn: 4096,
  };

  async function seed() {
    const t = setup();
    const asAdmin = await withUser(t, { clerkId: "admin_1", name: "Admin", roles: ["admin"] });
    const asAna = await withUser(t, { clerkId: "est_1", name: "Ana", roles: ["takeoff"] });
    return { t, asAdmin, asAna };
  }

  test("a run started for the lessons is tagged on the ledger and in the dashboard", async () => {
    const { t, asAdmin, asAna } = await seed();
    // per-phase settings are for the phases of the pass: this run takes the company's values
    await asAdmin.mutation(api.takeoffAgent.saveSettings, {
      ...company,
      phaseOverrides: { checking: { model: "claude-haiku-5-5", effort: "low", maxTurnsPerRun: 9 } },
    });

    const lessons = await asAna.mutation(api.takeoffAgent.startRun, {
      takeoffName: "Loja Centro",
      takeoffExternalId: "proj-loja",
      purpose: "review_lessons",
    });
    expect(lessons).toMatchObject({ model: "claude-opus-5-5", effort: "high", maxTurnsPerRun: 30 });
    const row = await t.run((ctx) => ctx.db.get("takeoffAgentRuns", lessons.runId));
    expect(row).toMatchObject({ purpose: "review_lessons", takeoffName: "Loja Centro" });
    expect(row?.passPhase).toBeUndefined();

    const chat = await asAna.mutation(api.takeoffAgent.startRun, { takeoffName: "Loja Centro" });
    const chatRow = await t.run((ctx) => ctx.db.get("takeoffAgentRuns", chat.runId));
    expect(chatRow?.purpose).toBeUndefined();

    const now = Date.now();
    const dash = await asAdmin.query(api.takeoffAgent.getDashboard, { now });
    const purposes = new Map(dash.recentRuns.map((r) => [r.id, r.purpose]));
    expect(purposes.get(lessons.runId)).toBe("review_lessons");
    expect(purposes.get(chat.runId)).toBeNull();

    const detail = await asAdmin.query(api.takeoffAgent.getRunDetail, {
      runId: lessons.runId,
      now,
    });
    expect(detail.run).toMatchObject({ purpose: "review_lessons", passPhase: null });
  });

  test("a run with a purpose of its own cannot also be a phase of the pass", async () => {
    const { t, asAdmin, asAna } = await seed();
    await asAdmin.mutation(api.takeoffAgent.saveSettings, company);
    const anaId = await t.run(async (ctx) => {
      const ana = await ctx.db
        .query("users")
        .withIndex("by_clerkId", (q) => q.eq("clerkId", "est_1"))
        .unique();
      return ana!._id;
    });
    const passId: Id<"takeoffAgentPasses"> = await t.run((ctx) =>
      ctx.db.insert("takeoffAgentPasses", {
        userId: anaId,
        takeoffExternalId: "proj-loja",
        status: "running",
        attempts: {},
        runs: 0,
        startedAt: Date.now(),
        updatedAt: Date.now(),
      })
    );

    await expect(
      asAna.mutation(api.takeoffAgent.startRun, {
        passId,
        passPhase: "checking",
        purpose: "review_lessons",
      })
    ).rejects.toThrow(/não pode pertencer a uma fase da passada/);
    await expect(
      asAna.mutation(api.takeoffAgent.startRun, {
        // @ts-expect-error not a purpose the backend knows
        purpose: "anything_else",
      })
    ).rejects.toThrow();
    const runs = await t.run((ctx) => ctx.db.query("takeoffAgentRuns").collect());
    expect(runs).toEqual([]);
  });

  test("learning by itself is a company setting, off by default, that the editor reads in its status", async () => {
    const { t, asAdmin, asAna } = await seed();
    const now = Date.now();
    expect((await asAna.query(api.takeoffAgent.getStatus, { now })).autoReviewLessons).toBe(false);

    await asAdmin.mutation(api.takeoffAgent.saveSettings, company);
    expect((await asAna.query(api.takeoffAgent.getStatus, { now })).autoReviewLessons).toBe(false);
    expect(
      (await asAdmin.query(api.takeoffAgent.getDashboard, { now })).settings.autoReviewLessons
    ).toBeUndefined();

    await asAdmin.mutation(api.takeoffAgent.saveSettings, { ...company, autoReviewLessons: true });
    expect((await asAna.query(api.takeoffAgent.getStatus, { now })).autoReviewLessons).toBe(true);
    expect(
      (await asAdmin.query(api.takeoffAgent.getDashboard, { now })).settings.autoReviewLessons
    ).toBe(true);

    // unchecked in the form: the field leaves the stored settings, it is not kept as false
    await asAdmin.mutation(api.takeoffAgent.saveSettings, {
      ...company,
      autoReviewLessons: false,
    });
    expect((await asAna.query(api.takeoffAgent.getStatus, { now })).autoReviewLessons).toBe(false);
    const stored = await t.run((ctx) => ctx.db.query("takeoffSettings").collect());
    const agent = stored.find((s) => s.kind === "agent");
    expect(agent && "autoReviewLessons" in agent).toBe(false);
  });

  test("only who configures the App Takeoff turns it on", async () => {
    const { asAdmin, asAna } = await seed();
    await asAdmin.mutation(api.takeoffAgent.saveSettings, company);
    await expect(
      asAna.mutation(api.takeoffAgent.saveSettings, { ...company, autoReviewLessons: true })
    ).rejects.toThrow();
    expect(
      (await asAna.query(api.takeoffAgent.getStatus, { now: Date.now() })).autoReviewLessons
    ).toBe(false);
  });
});
