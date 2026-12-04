/**
 * A bounded run of the built-in agent that is neither a message in the chat nor a phase of the
 * pass: its own system prompt, only the tools it needs and a fresh context. The store runs it
 * with the same machinery as the other two (`sendAgentMessage`), and the backend files the run
 * under the task's id, so the dashboard tells its cost from the cost of a takeoff.
 */
import type { TakeoffAgentRunPurpose } from "@rlpapp/shared/takeoff/agentRunPurpose";
import type { AgentContext } from "./context";

export interface AgentTask {
  /** The run's tag on the backend's ledger (`takeoffAgentRuns.purpose`). */
  id: TakeoffAgentRunPurpose;
  /** How the chat names the run where it starts, in Portuguese. */
  label: string;
  /** Names of the tools the run is offered. */
  tools: readonly string[];
  /** Model turns the run may take, under the company's own limit. */
  maxTurns: number;
  /** The whole system prompt, with the company's extra instructions appended. */
  systemPrompt(instructionsExtra?: string): string;
}

/** One run of a task, as `sendAgentMessage` takes it. */
export interface AgentTaskRun {
  task: AgentTask;
  /**
   * The context the run's tools get, when the caller watches or limits what they do (the
   * lessons run collects the memory entries proposed, and stops at a handful).
   */
  context?(ctx: AgentContext): AgentContext;
}
