import { DELETE_TOOLS } from "./deleteTools";
import { DUCT_TOOLS } from "./ductTools";
import { MEMORY_TOOLS } from "./memoryTools";
import { READ_TOOLS } from "./readTools";
import type { AgentTool } from "./toolTypes";
import { UPDATE_TOOLS } from "./updateTools";
import { VRF_TOOLS } from "./vrfTools";
import { WRITE_TOOLS } from "./writeTools";

/** Every tool the app offers to an AI agent, in the order a takeoff uses them. */
export const AGENT_TOOLS: readonly AgentTool[] = [
  ...MEMORY_TOOLS,
  ...READ_TOOLS,
  ...WRITE_TOOLS,
  ...UPDATE_TOOLS,
  ...DELETE_TOOLS,
  ...DUCT_TOOLS,
  ...VRF_TOOLS,
];
