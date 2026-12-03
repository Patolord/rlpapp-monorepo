/**
 * The pass driven by the backend's workflow (`takeoffAgentPass` in the Convex backend), for the
 * editor running on the web. The workflow owns the sequence: the editor sends it where the
 * takeoff stands and reads back the instruction it decided (`seq` grows with each decision),
 * then sends how the phase run ended. Each exchange is an event of the workflow, so the pass is
 * a durable record with the runs of each phase, and a reloaded page goes on with it.
 *
 * The backend takes each event once and only when it is the one it expects (`expects` on the
 * pass), so what this file sends is decided from that field, never guessed.
 *
 * The instruction is waited for on the host's subscription to the pass when there is one
 * (`PassApi.watch`, see `watch.ts`), and by reading the pass again and again where there is not
 * (the editor outside the dashboard, tests, an older host).
 *
 * The backend calls are injected (`PassApi`), so this is tested with no server.
 */
import type {
  TakeoffPassDecision,
  TakeoffPassPhaseId,
  TakeoffPassPhaseReport,
  TakeoffPassPlanSnapshot,
  TakeoffPassState,
  TakeoffPassUnit,
  TakeoffPassUnitProgress,
} from "@rlpapp/shared/takeoff/agentPass";
import type { PassDriver } from "./runner";
import { type WatchPass, waitOnPass } from "./watch";

/** The pass as the backend returns it (`takeoffAgentPass.get`). */
export interface ServerPass {
  id: string;
  status: "running" | "awaiting_approval" | "stuck" | "stopped" | "done" | "canceled" | "error";
  instruction: {
    seq: number;
    kind: "run" | "approval" | "done" | "stuck" | "stopped";
    phase?: TakeoffPassPhaseId;
    attempt?: number;
    missing?: string[];
    /** The unit of the marking the run is for, or that used its runs up. */
    unit?: TakeoffPassUnit;
  } | null;
  /**
   * The units of the marking as the editor that drives the pass last reported them, each with
   * the runs it used: what a second tab shows of a marking under way. Absent from a backend that
   * does not tell.
   */
  markingUnits?: (TakeoffPassUnitProgress & { attempts: number })[];
  /** The one event the pass takes now; null while the workflow decides, or once it ended. */
  expects: "takeoffState" | "phaseReport" | "planApproval" | "readingPages" | null;
  /** The reading run on the server, when this pass asked for it (see serverReading.ts). */
  reading?: {
    status: "uploading" | "running" | "ready" | "failed" | "skipped";
    pages: number;
    done: number;
    failed: number;
    message: string | null;
  } | null;
  errorMessage: string | null;
  /**
   * When the pass last showed it is being driven (an event of the pass, or a model call of its
   * phase run), in ms. Absent from a backend that does not tell.
   */
  lastActivityAt?: number;
}

export interface PassApi {
  start(args: {
    takeoffExternalId?: string;
    takeoffName?: string;
    workspaceId?: string;
    serverReading?: boolean;
  }): Promise<{ passId: string }>;
  /** The pass under way for this takeoff, or null. */
  active(takeoffExternalId: string): Promise<ServerPass | null>;
  get(passId: string): Promise<ServerPass>;
  reportState(passId: string, state: TakeoffPassState): Promise<unknown>;
  reportPhase(passId: string, seq: number, report: TakeoffPassPhaseReport): Promise<unknown>;
  /** `plan`: what the user approved, kept on the pass for audit. */
  approvePlan(passId: string, plan?: TakeoffPassPlanSnapshot): Promise<unknown>;
  /** The user sent the plan back with adjustments: the same pass plans again. */
  requestPlanRevision(passId: string, feedback: string): Promise<unknown>;
  cancel(passId: string): Promise<unknown>;
  /** Follow the pass through the host's subscription; absent where there is none. */
  watch?: WatchPass;
}

interface DriverTiming {
  /** Waits between two reads of the pass, in ms; a test passes a no-op. */
  sleep?: (ms: number) => Promise<void>;
  /** How long the workflow has to answer a report before the pass is given up on, in ms. */
  timeoutMs?: number;
  /** The user stopped the pass: the wait for the workflow ends at once. */
  signal?: AbortSignal;
}

export interface ServerDriverOptions extends DriverTiming {
  takeoffExternalId?: string;
  takeoffName?: string;
  workspaceId?: string;
  /** Where the takeoff stands now, to decide how to go on with a pass already under way. */
  state: TakeoffPassState;
  /**
   * The takeoff shows the plan approved by the user (its checkpoint). Only then is a pass that
   * waits for the approval approved here: a plan that was reopened was not approved.
   */
  planApproved: boolean;
  /** What the approved plan held, sent with the approval so the pass keeps it. */
  approvedPlan?: TakeoffPassPlanSnapshot | null;
  /**
   * The adjustments the user asked for when they sent the plan back (the takeoff keeps them
   * until a new plan is put up). Only then does a pass that waits for the approval go on to
   * plan again; a plan reopened any other way was not answered by the user.
   */
  planRevision?: string;
  /** A pass started here asks for the reading on the server (serverReading.ts). */
  serverReading?: boolean;
}

const POLL_FIRST_MS = 150;
const POLL_MAX_MS = 1200;
const DEFAULT_TIMEOUT_MS = 45_000;
const NO_ANSWER =
  "O servidor não respondeu à passada. Verifique a conexão e clique em Continuar passada.";

/** The backend did not answer, or ended the pass by itself. Written for the user. */
export class PassServerError extends Error {}

/** The user stopped the pass while it waited for the backend. */
export class PassAbortedError extends Error {}

/**
 * Take up the pass under way for this takeoff, or start one, from what the pass expects:
 *
 * - the takeoff's state: go on with it;
 * - the plan's approval: wait while the plan still waits on the takeoff; approve it when the
 *   takeoff shows the user approved; when the user sent it back with adjustments, tell the pass
 *   so and go on with it (it plans again); and when the plan was reopened some other way
 *   (corrected in the chat), end that pass and start another, so nothing is recorded that
 *   nobody answered;
 * - a phase run's report (the page was reloaded during the run): close that run as interrupted,
 *   which ends the pass, and start another. In the marking that run was one unit's: the units
 *   already done are done on the takeoff and are not run again, and the new pass runs the one
 *   that was under way as its first run of it (the runs are counted per pass);
 * - nothing (the workflow was deciding when the page was reloaded): end it and start another.
 */
export async function openServerPass(api: PassApi, opts: ServerDriverOptions): Promise<PassDriver> {
  const timing: DriverTiming = {
    sleep: opts.sleep,
    timeoutMs: opts.timeoutMs,
    signal: opts.signal,
  };
  const pass = opts.takeoffExternalId ? await api.active(opts.takeoffExternalId) : null;
  if (pass?.expects === "takeoffState") {
    return serverPassDriver(api, pass.id, { ...timing, lastSeq: pass.instruction?.seq ?? 0 });
  }
  if (pass?.expects === "planApproval") {
    if (opts.state.kind === "approval") {
      return serverPassDriver(api, pass.id, {
        ...timing,
        lastSeq: pass.instruction?.seq ?? 0,
        awaitingApproval: true,
      });
    }
    if (opts.planApproved) {
      await api.approvePlan(pass.id, opts.approvedPlan ?? undefined);
      return serverPassDriver(api, pass.id, { ...timing, lastSeq: pass.instruction?.seq ?? 0 });
    }
    const feedback = opts.planRevision?.trim();
    if (feedback && opts.state.kind === "phase" && opts.state.phase === "planning") {
      await api.requestPlanRevision(pass.id, feedback);
      return serverPassDriver(api, pass.id, { ...timing, lastSeq: pass.instruction?.seq ?? 0 });
    }
  }
  if (pass?.expects === "phaseReport" && pass.instruction) {
    await api.reportPhase(pass.id, pass.instruction.seq, { status: "aborted", tools: [] });
  } else if (pass) {
    await api.cancel(pass.id);
  }
  const { passId } = await api.start({
    takeoffExternalId: opts.takeoffExternalId,
    takeoffName: opts.takeoffName,
    workspaceId: opts.workspaceId,
    ...(opts.serverReading ? { serverReading: true } : {}),
  });
  return serverPassDriver(api, passId, timing);
}

export function serverPassDriver(
  api: PassApi,
  passId: string,
  opts: DriverTiming & {
    lastSeq?: number;
    /** The workflow already waits for the approval: it has nothing to be told. */
    awaitingApproval?: boolean;
  } = {},
): PassDriver {
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const signal = opts.signal;
  const wait = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  /** The wait between two reads, cut short when the user stops the pass. */
  const sleep = (ms: number): Promise<void> => {
    if (!signal) return wait(ms);
    return new Promise<void>((resolve, reject) => {
      const stop = () => reject(new PassAbortedError("stopped"));
      signal.addEventListener("abort", stop, { once: true });
      wait(ms).then(() => {
        signal.removeEventListener("abort", stop);
        resolve();
      }, reject);
    });
  };
  const stopIfAborted = () => {
    if (signal?.aborted) throw new PassAbortedError("stopped");
  };
  let lastSeq = opts.lastSeq ?? 0;
  let awaitingApproval = opts.awaitingApproval ?? false;

  /**
   * What a read of the pass means for the wait: the instruction the workflow decided after what
   * was just reported, null while it has not decided, and a throw when it never will.
   */
  const settle = (pass: ServerPass): NonNullable<ServerPass["instruction"]> | null => {
    if (pass.instruction && pass.instruction.seq > lastSeq) {
      lastSeq = pass.instruction.seq;
      return pass.instruction;
    }
    // the pass ended with no new instruction (the workflow failed, was canceled elsewhere
    // or ran out of loops): there is nothing to wait for
    if (pass.status === "error") {
      throw new PassServerError(
        `A passada falhou no servidor${pass.errorMessage ? `: ${pass.errorMessage}` : "."}`,
      );
    }
    if (pass.status === "canceled") {
      throw new PassServerError("A passada foi encerrada em outro lugar.");
    }
    if (pass.status !== "running" && pass.status !== "awaiting_approval") {
      throw new PassServerError(
        "A passada foi encerrada no servidor. Clique em Continuar passada para retomar.",
      );
    }
    return null;
  };

  /** The instruction the workflow decided after what was just reported. */
  async function nextInstruction(): Promise<NonNullable<ServerPass["instruction"]>> {
    const watch = api.watch;
    if (watch) {
      // the pass comes when the backend changes it: no read per wait
      return await waitOnPass({
        subscribe: (onChange, onError) => watch(passId, onChange, onError),
        read: () => api.get(passId),
        settle,
        timeoutMs,
        signal,
        aborted: () => new PassAbortedError("stopped"),
        timedOut: () => new PassServerError(NO_ANSWER),
      });
    }
    let waited = 0;
    let delay = POLL_FIRST_MS;
    for (;;) {
      stopIfAborted();
      const instruction = settle(await api.get(passId));
      if (instruction) return instruction;
      if (waited >= timeoutMs) throw new PassServerError(NO_ANSWER);
      await sleep(delay);
      waited += delay;
      delay = Math.min(POLL_MAX_MS, Math.round(delay * 1.5));
    }
  }

  return {
    passId,
    async decide(state): Promise<TakeoffPassDecision> {
      stopIfAborted();
      if (awaitingApproval && state.kind === "approval") return { kind: "approval" };
      awaitingApproval = false;
      await api.reportState(passId, state);
      const instruction = await nextInstruction();
      // the unit of the marking the workflow decided on: its runs are counted there
      const unit = instruction.unit ? { unit: instruction.unit } : {};
      switch (instruction.kind) {
        case "run":
          if (!instruction.phase) break;
          return {
            kind: "run",
            phase: instruction.phase,
            attempt: instruction.attempt ?? 1,
            ...unit,
          };
        case "approval":
          awaitingApproval = true;
          return { kind: "approval" };
        case "done":
          return { kind: "done" };
        case "stuck":
          if (!instruction.phase) break;
          return {
            kind: "stuck",
            phase: instruction.phase,
            missing: instruction.missing ?? [],
            ...unit,
          };
        case "stopped":
          break;
      }
      throw new PassServerError("A passada recebeu uma instrução inesperada do servidor.");
    },
    async report(turn) {
      await api.reportPhase(passId, lastSeq, turn);
    },
  };
}
