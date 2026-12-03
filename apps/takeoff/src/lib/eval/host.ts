/**
 * Where the eval's agent works: the takeoff its tools read and change. Two of them, behind one
 * interface, so the runner is the same in both:
 *
 * - the app open in a browser dev tab (`pnpm -F takeoff dev`), reached over the Vite bridge
 *   (scripts/vite-agent-bridge.ts): the tools run in the page, with the real PDFs, through
 *   `POST /mcp`, and the takeoff is read back from `GET /__eval/project`;
 * - an `AgentContext` in memory (lib/agent/testContext.ts), for the tests.
 *
 * A pass needs three things besides the tools: the takeoff after each phase, the pass started
 * before the first one, and the plan approved with no one there. The dev tab takes no edit but
 * a tool's, so there each goes the way the tab offers: the takeoff is fetched, the pass is
 * started with update_inventory (see `startPass`), and the plan approves itself when the tab was
 * opened with `&plan=auto` (lib/agent/appContext.ts), which is how the dev app applies it.
 */

import { type JSONSchema7, jsonSchema, type ToolSet, tool } from "ai";
import type { AgentContext } from "../agent/context";
import { buildAiSdkTools, toolResultToModelOutput } from "../agent/llm/tools";
import { AGENT_TOOLS } from "../agent/tools";
import { type ToolContent, ToolError, type ToolResult } from "../agent/toolTypes";
import { startPass } from "../agent/workflow";
import { migrateProject, type Project } from "../types";

export interface EvalHost {
  /** The agent tools as the model is offered them; `only` narrows them to a phase's. */
  tools(only?: readonly string[]): ToolSet;
  /** The takeoff as last read. */
  project(): Project;
  /** Read the takeoff again, after the agent worked on it. */
  refresh(): Promise<Project>;
  /** Start the pass, as the app does before the first phase: the plan gate holds from then on. */
  startPass(): Promise<void>;
  /** A tool run by the eval itself, outside the model's conversation. */
  call(name: string, args?: Record<string, unknown>): Promise<ToolResult>;
}

const offered = (only?: readonly string[]) =>
  only ? AGENT_TOOLS.filter((t) => only.includes(t.name)) : AGENT_TOOLS;

/** The first text of a tool result parsed as JSON; null when it has none or it failed. */
export function resultJson(result: ToolResult | undefined): Record<string, unknown> | null {
  if (!result || result.isError) return null;
  const part = result.content.find((c) => c.type === "text");
  if (part?.type !== "text") return null;
  try {
    const parsed: unknown = JSON.parse(part.text);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/** A takeoff in memory. No one is there to approve the plan, so its checkpoint approves itself. */
export function contextHost(base: AgentContext): EvalHost {
  const ctx: AgentContext = { ...base, autoApprovePlan: () => true };
  return {
    tools: (only) => buildAiSdkTools(ctx, undefined, offered(only)),
    project: () => ctx.project(),
    refresh: async () => ctx.project(),
    startPass: async () => ctx.commit(startPass),
    async call(name, args = {}) {
      const found = AGENT_TOOLS.find((t) => t.name === name);
      if (!found) throw new Error(`no tool ${name}`);
      try {
        return await found.run(args, ctx);
      } catch (e) {
        if (!(e instanceof ToolError)) throw e;
        return { content: [{ type: "text", text: e.message }], isError: true };
      }
    },
  };
}

/** One `tools/call` over the bridge; a refusal of the bridge or the protocol is a failed result. */
async function callDevTool(
  mcpUrl: string,
  id: number,
  name: string,
  args: Record<string, unknown>,
  fetchFn: typeof fetch,
): Promise<ToolResult> {
  const failed = (text: string): ToolResult => ({
    content: [{ type: "text", text }],
    isError: true,
  });
  const res = await fetchFn(mcpUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id,
      method: "tools/call",
      params: { name, arguments: args },
    }),
  });
  const text = await res.text();
  if (!res.ok) return failed(`MCP HTTP ${res.status}: ${text}`);
  const parsed = JSON.parse(text) as {
    error?: { message?: string };
    result?: { content?: ToolContent[]; isError?: boolean };
  };
  if (parsed.error) return failed(parsed.error.message ?? "MCP error");
  return { content: parsed.result?.content ?? [], isError: parsed.result?.isError };
}

/** Build a `ToolSet` that proxies each `AGENT_TOOLS` call over JSON-RPC to `/mcp`. */
export function buildMcpProxyTools(
  mcpUrl: string,
  opts: { fetchFn?: typeof fetch; only?: readonly string[] } = {},
): ToolSet {
  let reqSeq = 1;
  const out: ToolSet = {};
  for (const agentTool of offered(opts.only)) {
    out[agentTool.name] = tool({
      description: agentTool.description,
      inputSchema: jsonSchema<Record<string, unknown>>(
        agentTool.inputSchema as unknown as JSONSchema7,
      ),
      execute: (args): Promise<ToolResult> =>
        callDevTool(
          mcpUrl,
          reqSeq++,
          agentTool.name,
          args && typeof args === "object" ? args : {},
          opts.fetchFn ?? fetch,
        ),
      toModelOutput: ({ output }) => toolResultToModelOutput(output),
    });
  }
  return out;
}

/** Fetch the current takeoff `Project` JSON from the Vite browser-dev bridge (`GET /__eval/project`). */
export async function fetchDevProject(
  devOrigin: string,
  fetchFn: typeof fetch = fetch,
): Promise<Project> {
  const origin = devOrigin.replace(/\/+$/, "");
  const url = `${origin}/__eval/project`;
  let res: Response;
  try {
    res = await fetchFn(url, { method: "GET" });
  } catch (e) {
    const why = e instanceof Error ? e.message : String(e);
    throw new Error(
      `Não foi possível falar com o app em ${origin} (${why}): rode \`pnpm -F takeoff dev\` e abra uma aba com ?pdf=<caminho do PDF>.`,
    );
  }
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`Falha ao ler o takeoff do navegador (${res.status}): ${text}`);
  }
  return migrateProject(JSON.parse(text));
}

/** The app open in a browser dev tab at `devUrl` (its origin, `http://localhost:1420`). */
export function devTabHost(devUrl: string, fetchFn: typeof fetch = fetch): EvalHost {
  const origin = devUrl.replace(/\/+$/, "");
  const mcpUrl = `${origin}/mcp`;
  let current: Project | null = null;
  let reqSeq = 1_000_000;

  const refresh = async (): Promise<Project> => {
    current = await fetchDevProject(origin, fetchFn);
    return current;
  };
  const call = (name: string, args: Record<string, unknown> = {}) =>
    callDevTool(mcpUrl, reqSeq++, name, args, fetchFn);

  return {
    tools: (only) => buildMcpProxyTools(mcpUrl, { fetchFn, only }),
    project() {
      if (!current) throw new Error("the takeoff of the dev tab was not read yet");
      return current;
    },
    refresh,
    // On a takeoff with no pass, update_inventory with restart leaves exactly what `startPass`
    // does (an empty inventory, no plan): the one way the tab offers to start one. A takeoff
    // that already has a pass keeps it, as in the app.
    async startPass() {
      if ((await refresh()).aiWorkflow) return;
      const started = await call("update_inventory", { restart: true });
      if (started.isError) {
        const why = started.content.flatMap((c) => (c.type === "text" ? [c.text] : [])).join(" ");
        throw new Error(`Não foi possível iniciar a passada na aba do app: ${why}`);
      }
      await refresh();
    },
    call,
  };
}
