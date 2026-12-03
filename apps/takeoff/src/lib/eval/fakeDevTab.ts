/**
 * A stand-in for the app's dev tab in the eval tests: the two routes of the Vite bridge
 * (scripts/vite-agent-bridge.ts) answered from a takeoff in memory (lib/agent/testContext.ts),
 * with the app's own MCP protocol. A tab opened with `&plan=auto` is a `fakeApp` made with
 * `autoApprovePlan: true`.
 */
import { handleMcpPost } from "../agent/protocol";
import type { FakeApp } from "../agent/testContext";
import { AGENT_TOOLS } from "../agent/tools";

export interface FakeDevTab {
  fetch: typeof fetch;
  /** The tools called over `/mcp`, in order. */
  called: string[];
}

export function fakeDevTab(app: FakeApp): FakeDevTab {
  const called: string[] = [];
  const answer = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = String(input);
    if (url.endsWith("/__eval/project")) {
      return new Response(JSON.stringify(app.project()), { status: 200 });
    }
    if (!url.endsWith("/mcp")) return new Response("not found", { status: 404 });
    const body = String(init?.body ?? "");
    const name = (JSON.parse(body) as { params?: { name?: unknown } }).params?.name;
    if (typeof name === "string") called.push(name);
    const reply = await handleMcpPost(
      {
        name: "takeoff",
        title: "Takeoff",
        version: "test",
        instructions: "",
        tools: AGENT_TOOLS,
        context: app.ctx,
      },
      body,
    );
    return new Response(reply.body, { status: reply.status });
  };
  return { fetch: answer as typeof fetch, called };
}
