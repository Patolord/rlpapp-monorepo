import { resetMcpEnvForTests } from "@rlpapp/env/mcp";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { isAllowedHost, mcpResourceUrl, parseAllowedHosts } from "./host";

describe("MCP host allow-list", () => {
  test("parses comma-separated hosts", () => {
    expect(parseAllowedHosts("localhost:3001, app.rlpeng.com.br ")).toEqual([
      "localhost:3001",
      "app.rlpeng.com.br",
    ]);
  });

  test("accepts an allowed Host header", () => {
    const allowed = parseAllowedHosts("localhost:3001,app.rlpeng.com.br");
    expect(isAllowedHost("localhost:3001", allowed)).toBe(true);
    expect(isAllowedHost("APP.RLPENG.COM.BR", allowed)).toBe(true);
  });

  test("rejects a missing or unknown Host header", () => {
    const allowed = parseAllowedHosts("app.rlpeng.com.br");
    expect(isAllowedHost(null, allowed)).toBe(false);
    expect(isAllowedHost("evil.example", allowed)).toBe(false);
  });

  test("rejects a multi-value Host header", () => {
    const allowed = parseAllowedHosts("app.rlpeng.com.br");
    expect(isAllowedHost("app.rlpeng.com.br,evil.example", allowed)).toBe(
      false
    );
  });
});

describe("URL do /mcp sem variáveis MCP_*", () => {
  beforeEach(() => {
    resetMcpEnvForTests();
    vi.stubEnv("VITE_CONVEX_URL", "https://some.convex.cloud");
    vi.stubEnv("VITE_CLERK_PUBLISHABLE_KEY", "pk_test_x");
    vi.stubEnv("VERCEL_URL", "rlpapp-web-abc.vercel.app");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    resetMcpEnvForTests();
  });

  const resolve = (host: string) =>
    mcpResourceUrl(new Request("http://internal/mcp", { headers: { host } }));

  test("produção, staging, preview e desenvolvimento respondem no próprio host", () => {
    expect(resolve("app.rlpeng.com.br")).toEqual({ url: "https://app.rlpeng.com.br/mcp" });
    expect(resolve("staging.rlpeng.com.br")).toEqual({ url: "https://staging.rlpeng.com.br/mcp" });
    expect(resolve("rlpapp-web-abc.vercel.app")).toEqual({
      url: "https://rlpapp-web-abc.vercel.app/mcp",
    });
    expect(resolve("localhost:3001")).toEqual({ url: "http://localhost:3001/mcp" });
    expect(resolve("LOCALHOST:3001")).toEqual({ url: "http://localhost:3001/mcp" });
  });

  test("host de fora é recusado", () => {
    const result = resolve("evil.example");
    expect("denied" in result && result.denied.status).toBe(403);
  });
});
