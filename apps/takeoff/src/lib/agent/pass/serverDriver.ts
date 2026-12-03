/**
 * The pass driven by the backend's workflow (`takeoffAgentPass` in the Convex backend), for the
 * editor running on the web. The workflow owns the sequence: the editor sends it where the
 * takeoff stands and reads back the instruction it decided (`seq` grows with each decision),
 * then sends how the phase run ended. Each exchange is an event of the workflow, so the pass is
 * a durable record with the runs of each phase, and a reloaded page goes on with it.
 *
 * The backend calls are injected (`PassApi`), so this is tested with no server.
 */
import type {
  TakeoffPassDecision,
  TakeoffPassPhaseId,
  TakeoffPassPhaseReport,
  TakeoffPassState,
} from "@rlpapp/shared/takeoff/agentPass";
import type { PassDriver } from "./runner";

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
  } | null;
  errorMessage: string | null;
}

export interface PassApi {
  start(args: {
    takeoffExternalId?: string;
    takeoffName?: string;
    workspaceId?: string;
  }): Promise<{ passId: string }>;
  /** The pass under way for this takeoff, or null. */
  active(takeoffExternalId: string): Promise<ServerPass | null>;
  get(passId: string): Promise<ServerPass>;
  reportState(passId: string, state: TakeoffPassState): Promise<unknown>;
  reportPhase(passId: string, seq: number, report: TakeoffPassPhaseReport): Promise<unknown>;
  approvePlan(passId: string): Promise<unknown>;
  cancel(passId: string): Promise<unknown>;
}

export interface ServerDriverOptions {
  takeoffExternalId?: string;
  takeoffName?: string;
  workspaceId?: string;
  /** Where the takeoff stands now, to decide how to go on with a pass already under way. */
  state: TakeoffPassState;
  /** Waits between two reads of the pass, in ms; a test passes a no-op. */
  sleep?: (ms: number) => Promise<void>;
  /** How long the workflow has to answer a report before the pass is given up on, in ms. */
  timeoutMs?: number;
}

const POLL_FIRST_MS = 150;
const POLL_MAX_MS = 1200;
const DEFAULT_TIMEOUT_MS = 45_000;

/** The backend did not answer, or ended the pass by itself. Written for the user. */
export class PassServerError extends Error {}

/**
 * Take up the pass under way for this takeoff, or start one. A pass left in the middle of a
 * phase run (the page was reloaded) is closed and a new one started: the workflow waits for
 * that run's report, which will never come. A pass waiting for the plan's approval is kept, and
 * approved here when the takeoff shows the user already approved the plan.
 */
export async function openServerPass(api: PassApi, opts: ServerDriverOptions): Promise<PassDriver> {
  let pass = opts.takeoffExternalId ? await api.active(opts.takeoffExternalId) : null;
  if (pass?.status === "running" && pass.instruction?.kind === "run") {
    await api.reportPhase(pass.id, pass.instruction.seq, { status: "aborted", tools: [] });
    pass = null;
  }
  if (pass?.status === "awaiting_approval" && opts.state.kind !== "approval") {
    await api.approvePlan(pass.id);
  }
  const passId =
    pass?.id ??
    (
      await api.start({
        takeoffExternalId: opts.takeoffExternalId,
        takeoffName: opts.takeoffName,
        workspaceId: opts.workspaceId,
      })
    ).passId;
  return serverPassDriver(api, passId, {
    lastSeq: pass?.instruction?.seq ?? 0,
    awaitingApproval: pass?.status === "awaiting_approval" && opts.state.kind === "approval",
    sleep: opts.sleep,
    timeoutMs: opts.timeoutMs,
  });
}

export function serverPassDriver(
  api: PassApi,
  passId: string,
  opts: {
    lastSeq?: number;
    /** The workflow already waits for the approval: it has nothing to be told. */
    awaitingApproval?: boolean;
    sleep?: (ms: number) => Promise<void>;
    timeoutMs?: number;
  } = {},
): PassDriver {
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  let lastSeq = opts.lastSeq ?? 0;
  let awaitingApproval = opts.awaitingApproval ?? false;

  /** The instruction the workflow decided after what was just reported. */
  async function nextInstruction(): Promise<NonNullable<ServerPass["instruction"]>> {
    let waited = 0;
    let delay = POLL_FIRST_MS;
    for (;;) {
      const pass = await api.get(passId);
      if (pass.instruction && pass.instruction.seq > lastSeq) {
        lastSeq = pass.instruction.seq;
        return pass.instruction;
      }
      if (pass.status === "error") {
        throw new PassServerError(
          `A passada falhou no servidor${pass.errorMessage ? `: ${pass.errorMessage}` : "."}`,
        );
      }
      if (pass.status === "canceled") {
        throw new PassServerError("A passada foi encerrada em outro lugar.");
      }
      if (waited >= timeoutMs) {
        throw new PassServerError(
          "O servidor não respondeu à passada. Verifique a conexão e clique em Continuar passada.",
        );
      }
      await sleep(delay);
      waited += delay;
      delay = Math.min(POLL_MAX_MS, Math.round(delay * 1.5));
    }
  }

  return {
    passId,
    async decide(state): Promise<TakeoffPassDecision> {
      if (awaitingApproval && state.kind === "approval") return { kind: "approval" };
      awaitingApproval = false;
      await api.reportState(passId, state);
      const instruction = await nextInstruction();
      switch (instruction.kind) {
        case "run":
          if (!instruction.phase) break;
          return { kind: "run", phase: instruction.phase, attempt: instruction.attempt ?? 1 };
        case "approval":
          awaitingApproval = true;
          return { kind: "approval" };
        case "done":
          return { kind: "done" };
        case "stuck":
          if (!instruction.phase) break;
          return { kind: "stuck", phase: instruction.phase, missing: instruction.missing ?? [] };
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
