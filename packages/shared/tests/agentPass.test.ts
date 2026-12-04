import { describe, expect, test } from "vitest";
import {
  decideTakeoffPassStep,
  emptyTakeoffPassTally,
  TAKEOFF_PASS_MAX_PLAN_REVISIONS,
  TAKEOFF_PASS_MAX_RUNS,
  TAKEOFF_PASS_MAX_UNITS,
  type TakeoffPassDecision,
  type TakeoffPassState,
  type TakeoffPassTally,
  type TakeoffPassUnit,
  takeoffPassMaxRuns,
  takeoffPassPhase,
  takeoffPassRunLabel,
  tallyTakeoffPassDecision,
} from "../src/takeoff/agentPass";

const exaust: TakeoffPassUnit = { id: "d:exaustao", label: "Exaustão" };
const infra: TakeoffPassUnit = { id: "d:infra ac", label: "Infra AC" };
const unitN = (n: number): TakeoffPassUnit => ({ id: `d:u${n}`, label: `Disciplina ${n}` });

/** The marking with `unit` next, as the editor reports it. */
const marking = (unit: TakeoffPassUnit, remaining = 1): TakeoffPassState => ({
  kind: "phase",
  phase: "marking",
  missing: [`${unit.label}: falta marcar`],
  marking: {
    unit,
    remaining,
    units: [{ ...unit, entries: 2, covered: 0 }],
  },
});

const checking: TakeoffPassState = { kind: "phase", phase: "checking", missing: ["fechar"] };

/** Decide and count, as a driver does between two steps. */
function step(
  tally: TakeoffPassTally,
  state: TakeoffPassState,
): { tally: TakeoffPassTally; decision: TakeoffPassDecision } {
  const decision = decideTakeoffPassStep(state, tally.attempts, tally.runs, tally.unitRuns);
  return { tally: tallyTakeoffPassDecision(tally, decision), decision };
}

const MARKING_ATTEMPTS = takeoffPassPhase("marking").maxAttempts;

describe("takeoffPassMaxRuns", () => {
  test("is the pass's total for one unit, plus a unit's runs for each one after the first", () => {
    expect(takeoffPassMaxRuns(1)).toBe(TAKEOFF_PASS_MAX_RUNS);
    expect(takeoffPassMaxRuns(2)).toBe(TAKEOFF_PASS_MAX_RUNS + MARKING_ATTEMPTS);
    expect(takeoffPassMaxRuns(5)).toBe(TAKEOFF_PASS_MAX_RUNS + 4 * MARKING_ATTEMPTS);
  });

  test("never goes under the total of a pass with no units, nor over the cap of units", () => {
    expect(takeoffPassMaxRuns(0)).toBe(TAKEOFF_PASS_MAX_RUNS);
    expect(takeoffPassMaxRuns(-3)).toBe(TAKEOFF_PASS_MAX_RUNS);
    expect(takeoffPassMaxRuns(Number.NaN)).toBe(TAKEOFF_PASS_MAX_RUNS);
    const cap = TAKEOFF_PASS_MAX_RUNS + (TAKEOFF_PASS_MAX_UNITS - 1) * MARKING_ATTEMPTS;
    expect(takeoffPassMaxRuns(TAKEOFF_PASS_MAX_UNITS)).toBe(cap);
    expect(takeoffPassMaxRuns(TAKEOFF_PASS_MAX_UNITS + 30)).toBe(cap);
    expect(takeoffPassMaxRuns(1e9)).toBe(cap);
  });

  test("grows with the plans the user sent back, the first few of them", () => {
    const planning = takeoffPassPhase("planning").maxAttempts;
    expect(takeoffPassMaxRuns(1, 1)).toBe(TAKEOFF_PASS_MAX_RUNS + planning);
    expect(takeoffPassMaxRuns(3, 2)).toBe(
      TAKEOFF_PASS_MAX_RUNS + 2 * MARKING_ATTEMPTS + 2 * planning,
    );
    const cap = TAKEOFF_PASS_MAX_RUNS + TAKEOFF_PASS_MAX_PLAN_REVISIONS * planning;
    expect(takeoffPassMaxRuns(1, TAKEOFF_PASS_MAX_PLAN_REVISIONS)).toBe(cap);
    expect(takeoffPassMaxRuns(1, TAKEOFF_PASS_MAX_PLAN_REVISIONS + 40)).toBe(cap);
    expect(takeoffPassMaxRuns(1, -2)).toBe(TAKEOFF_PASS_MAX_RUNS);
    expect(takeoffPassMaxRuns(1, Number.NaN)).toBe(TAKEOFF_PASS_MAX_RUNS);
  });

  test("a plan sent back leaves the marking the runs it had", () => {
    // the pass's total is used up by planning runs the user asked for: without counting them
    // the marking would be refused its first run
    const used = TAKEOFF_PASS_MAX_RUNS;
    expect(decideTakeoffPassStep(marking(exaust), {}, used)).toMatchObject({ kind: "stuck" });
    expect(decideTakeoffPassStep(marking(exaust), {}, used, [], 1)).toMatchObject({
      kind: "run",
      phase: "marking",
      attempt: 1,
    });
  });
});

describe("decideTakeoffPassStep, the marking by units", () => {
  test("a run of the marking is for the unit the state names, counted from the unit's own runs", () => {
    expect(decideTakeoffPassStep(marking(exaust, 2), {}, 2)).toEqual({
      kind: "run",
      phase: "marking",
      attempt: 1,
      unit: exaust,
    });
    // the phase ran four times already, all for another unit: this one is on its first run
    const used = [{ ...exaust, attempts: MARKING_ATTEMPTS }];
    expect(decideTakeoffPassStep(marking(infra), { marking: MARKING_ATTEMPTS }, 6, used)).toEqual({
      kind: "run",
      phase: "marking",
      attempt: 1,
      unit: infra,
    });
    expect(
      decideTakeoffPassStep(marking(infra), { marking: 5 }, 7, [
        ...used,
        { ...infra, attempts: 1 },
      ]),
    ).toMatchObject({ kind: "run", attempt: 2, unit: infra });
  });

  test("carries only the unit's id and label, whatever else the state holds", () => {
    const state = marking({ ...exaust, entries: 9 } as TakeoffPassUnit);
    const decision = decideTakeoffPassStep(state, {}, 0);
    expect(decision).toEqual({ kind: "run", phase: "marking", attempt: 1, unit: exaust });
  });

  test("a unit that used its runs makes the pass stuck, naming the unit and what it lacks", () => {
    const used = [
      { ...exaust, attempts: 1 },
      { ...infra, attempts: MARKING_ATTEMPTS },
    ];
    expect(decideTakeoffPassStep(marking(infra), { marking: 5 }, 7, used)).toEqual({
      kind: "stuck",
      phase: "marking",
      missing: ["Infra AC: falta marcar"],
      unit: infra,
    });
    // the other unit still has its own
    expect(decideTakeoffPassStep(marking(exaust), { marking: 5 }, 7, used)).toMatchObject({
      kind: "run",
      attempt: 2,
      unit: exaust,
    });
  });

  test("a failing unit is retried alone, and the units that went well cost it nothing", () => {
    let tally = emptyTakeoffPassTally();
    const ran: [string, number][] = [];
    const run = (state: TakeoffPassState) => {
      const next = step(tally, state);
      tally = next.tally;
      if (next.decision.kind === "run") {
        ran.push([next.decision.unit?.label ?? next.decision.phase, next.decision.attempt]);
      }
      return next.decision;
    };
    run(marking(exaust, 2));
    for (let i = 0; i < MARKING_ATTEMPTS; i++) run(marking(infra));
    expect(ran).toEqual([
      ["Exaustão", 1],
      ["Infra AC", 1],
      ["Infra AC", 2],
      ["Infra AC", 3],
      ["Infra AC", 4],
    ]);
    expect(run(marking(infra))).toMatchObject({ kind: "stuck", unit: infra });
    expect(tally).toEqual({
      attempts: { marking: 5 },
      runs: 5,
      unitRuns: [
        { ...exaust, attempts: 1 },
        { ...infra, attempts: MARKING_ATTEMPTS },
      ],
    });
  });

  test("a unit the check sends back goes on from the runs it already used", () => {
    let tally = emptyTakeoffPassTally();
    ({ tally } = step(tally, marking(exaust)));
    ({ tally } = step(tally, checking));
    const back = step(tally, marking(exaust));
    expect(back.decision).toEqual({ kind: "run", phase: "marking", attempt: 2, unit: exaust });
    // the check's own count is per phase, as before
    expect(step(back.tally, checking).decision).toMatchObject({ phase: "checking", attempt: 2 });
  });

  test("the total of runs grows with the units the marking ran, the one about to run included", () => {
    // ten runs made, one unit run so far: a second unit still fits, a second run of the first
    // one does not
    const one = [{ ...exaust, attempts: 1 }];
    expect(decideTakeoffPassStep(marking(infra), {}, TAKEOFF_PASS_MAX_RUNS, one)).toMatchObject({
      kind: "run",
      unit: infra,
    });
    expect(decideTakeoffPassStep(marking(exaust), {}, TAKEOFF_PASS_MAX_RUNS, one)).toMatchObject({
      kind: "stuck",
      unit: exaust,
    });
    // the other phases get the same total the marking earned
    expect(decideTakeoffPassStep(checking, {}, TAKEOFF_PASS_MAX_RUNS, one)).toMatchObject({
      kind: "stuck",
      phase: "checking",
    });
    const two = [...one, { ...infra, attempts: 1 }];
    expect(decideTakeoffPassStep(checking, {}, TAKEOFF_PASS_MAX_RUNS, two)).toMatchObject({
      kind: "run",
      phase: "checking",
    });
    expect(
      decideTakeoffPassStep(checking, {}, TAKEOFF_PASS_MAX_RUNS + MARKING_ATTEMPTS, two),
    ).toMatchObject({ kind: "stuck", phase: "checking" });
  });

  test("a marking of many units, each done in one run, gets through", () => {
    let tally: TakeoffPassTally = { attempts: { reading: 1, planning: 1 }, runs: 2, unitRuns: [] };
    for (let n = 1; n <= TAKEOFF_PASS_MAX_UNITS; n++) {
      const next = step(tally, marking(unitN(n)));
      expect(next.decision).toMatchObject({ kind: "run", attempt: 1, unit: unitN(n) });
      tally = next.tally;
    }
    expect(step(tally, checking).decision).toMatchObject({ kind: "run", phase: "checking" });
  });

  test("whatever the editor reports, the pass stops at the total of the cap of units", () => {
    const cap = takeoffPassMaxRuns(TAKEOFF_PASS_MAX_UNITS);
    let tally = emptyTakeoffPassTally();
    let ran = 0;
    // an editor that names a new unit every time: each is on its first run, for ever
    for (let n = 1; n <= cap + 20; n++) {
      const next = step(tally, marking(unitN(n)));
      tally = next.tally;
      if (next.decision.kind !== "run") {
        expect(next.decision).toMatchObject({ kind: "stuck", phase: "marking", unit: unitN(n) });
        break;
      }
      ran++;
    }
    expect(ran).toBe(cap);
  });

  test("a marking state with no unit is counted per phase, as an editor from before the units", () => {
    const old: TakeoffPassState = { kind: "phase", phase: "marking", missing: ["falta"] };
    expect(decideTakeoffPassStep(old, { marking: 1 }, 3)).toEqual({
      kind: "run",
      phase: "marking",
      attempt: 2,
    });
    expect(decideTakeoffPassStep(old, { marking: MARKING_ATTEMPTS }, 6)).toEqual({
      kind: "stuck",
      phase: "marking",
      missing: ["falta"],
    });
    // the units of another phase's state are not a unit to run
    const checkingWithUnits: TakeoffPassState = {
      kind: "phase",
      phase: "checking",
      missing: [],
      marking: { remaining: 0, units: [{ ...exaust, entries: 1, covered: 1 }] },
    };
    expect(decideTakeoffPassStep(checkingWithUnits, {}, 3)).toEqual({
      kind: "run",
      phase: "checking",
      attempt: 1,
    });
  });

  test("a pass counted per phase before the units goes on: its units start from their first run", () => {
    // saved before the change: three runs of the marking, no unit recorded
    expect(decideTakeoffPassStep(marking(exaust), { marking: 3 }, 5, [])).toEqual({
      kind: "run",
      phase: "marking",
      attempt: 1,
      unit: exaust,
    });
    // and the total it had still stops it
    expect(
      decideTakeoffPassStep(marking(exaust), { marking: 4 }, TAKEOFF_PASS_MAX_RUNS, []),
    ).toMatchObject({ kind: "stuck", unit: exaust });
  });
});

describe("tallyTakeoffPassDecision", () => {
  test("counts a run for its phase, the pass and, in the marking, its unit", () => {
    const first = tallyTakeoffPassDecision(emptyTakeoffPassTally(), {
      kind: "run",
      phase: "marking",
      attempt: 1,
      unit: exaust,
    });
    expect(first).toEqual({
      attempts: { marking: 1 },
      runs: 1,
      unitRuns: [{ ...exaust, attempts: 1 }],
    });
    // the label follows the unit as it is named now
    const renamed = { id: exaust.id, label: "EXAUSTÃO" };
    expect(
      tallyTakeoffPassDecision(first, { kind: "run", phase: "marking", attempt: 2, unit: renamed }),
    ).toEqual({
      attempts: { marking: 2 },
      runs: 2,
      unitRuns: [{ ...renamed, attempts: 2 }],
    });
    expect(
      tallyTakeoffPassDecision(first, { kind: "run", phase: "checking", attempt: 1 }),
    ).toEqual({
      attempts: { marking: 1, checking: 1 },
      runs: 2,
      unitRuns: [{ ...exaust, attempts: 1 }],
    });
  });

  test("counts nothing for a decision that runs nothing", () => {
    const tally = { attempts: { reading: 1 }, runs: 1, unitRuns: [] };
    for (const decision of [
      { kind: "approval" },
      { kind: "done" },
      { kind: "stuck", phase: "marking", missing: [], unit: exaust },
    ] as TakeoffPassDecision[]) {
      expect(tallyTakeoffPassDecision(tally, decision)).toBe(tally);
    }
  });
});

describe("takeoffPassRunLabel", () => {
  test("is the phase, with the unit after it for a run of the marking made for one", () => {
    expect(takeoffPassRunLabel("marking", "Exaustão")).toBe("Marcação · Exaustão");
    expect(takeoffPassRunLabel("marking")).toBe("Marcação");
    expect(takeoffPassRunLabel("marking", null)).toBe("Marcação");
    expect(takeoffPassRunLabel("marking", "  ")).toBe("Marcação");
    expect(takeoffPassRunLabel("checking", undefined)).toBe("Conferência");
  });
});
