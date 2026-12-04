import { DELETE_TOOLS } from "./deleteTools";
import { DOCUMENT_TOOLS } from "./documentTools";
import { DUCT_TOOLS } from "./ductTools";
import { LINE_TOOLS } from "./lineTools";
import { MEMORY_TOOLS } from "./memoryTools";
import { READ_TOOLS } from "./readTools";
import type { AgentTool } from "./toolTypes";
import { UPDATE_TOOLS } from "./updateTools";
import { VRF_TOOLS } from "./vrfTools";
import { withPlanGate } from "./workflow";
import { WORKFLOW_TOOLS } from "./workflowTools";
import { WRITE_TOOLS } from "./writeTools";

/**
 * Every tool the app offers to an AI agent, in the order a takeoff uses them. The tools that
 * mark quantities carry the plan gate of the pass (see workflow.ts).
 */
export const AGENT_TOOLS: readonly AgentTool[] = [
  ...MEMORY_TOOLS,
  ...WORKFLOW_TOOLS,
  ...READ_TOOLS,
  ...DOCUMENT_TOOLS,
  ...LINE_TOOLS,
  ...WRITE_TOOLS,
  ...UPDATE_TOOLS,
  ...DELETE_TOOLS,
  ...DUCT_TOOLS,
  ...VRF_TOOLS,
].map(withPlanGate);
