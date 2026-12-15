import { ROLES } from "@rlpapp/shared/auth/permissions";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { internal } from "../convex/_generated/api";
import { TEST_LOGIN_PREFIX, testLogins } from "../convex/model/identity/testLogins";
import { setup } from "./helpers";

type ClerkCall = { method: string; path: string; body: Record<string, unknown> | null };

/** Clerk de mentira: guarda as contas por login e registra as chamadas. */
function stubClerk(existing: Record<string, string> = {}) {
  const accounts = new Map(Object.entries(existing));
  const calls: ClerkCall[] = [];
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = init?.method ?? "GET";
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
    calls.push({ method, path: url.pathname + url.search, body });
    const account = (username: string, id: string) => ({
      id,
      username,
      first_name: null,
      last_name: null,
      email_addresses: [],
    });
    const json = (data: unknown) =>
      new Response(JSON.stringify(data), { headers: { "Content-Type": "application/json" } });

    if (method === "GET" && url.pathname === "/v1/users") {
      const username = url.searchParams.get("username") ?? "";
      const id = accounts.get(username);
      return json(id ? [account(username, id)] : []);
    }
    if (method === "POST" && url.pathname === "/v1/users") {
      const username = String(body?.username);
      const id = `user_${username}`;
      accounts.set(username, id);
      return json(account(username, id));
    }
    if (method === "PATCH" && url.pathname.startsWith("/v1/users/")) {
      return json(account("", url.pathname.split("/").pop() ?? ""));
    }
    return new Response("{}", { status: 404 });
  });
  return calls;
}

const PASSWORD = "senha-de-teste-123";

describe("logins de teste", () => {
  beforeEach(() => {
    vi.stubEnv("CLERK_SECRET_KEY", "sk_test_abc");
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  test("há um login por acesso, todos com o prefixo de teste", () => {
    const logins = testLogins();
    expect(logins.map((login) => login.roles)).toEqual(ROLES.map((role) => [role]));
    expect(new Set(logins.map((login) => login.username)).size).toBe(ROLES.length);
    for (const login of logins) {
      expect(login.username.startsWith(TEST_LOGIN_PREFIX)).toBe(true);
      // logins do Clerk: letras, números, "-" e "_"
      expect(login.username).toMatch(/^[a-z0-9_-]+$/);
    }
  });

  test("seed cria a conta no Clerk e o cadastro com o acesso de cada login", async () => {
    const t = setup();
    const calls = stubClerk();

    const result = await t.action(internal.testLogins.seed, { password: PASSWORD });

    expect(result.map((login) => login.created)).toEqual(ROLES.map(() => true));
    expect(calls.filter((call) => call.method === "POST")).toHaveLength(ROLES.length);
    expect(calls.find((call) => call.method === "POST")?.body).toMatchObject({
      username: "teste_diretoria",
      password: PASSWORD,
    });

    const users = await t.run((ctx) => ctx.db.query("users").collect());
    expect(users).toHaveLength(ROLES.length);
    const compras = users.find((user) => user.username === "teste_compras");
    expect(compras).toMatchObject({
      name: "Teste Compras",
      clerkId: "user_teste_compras",
      roles: ["compras"],
      isActive: true,
    });
  });

  test("rodar de novo regrava a senha e devolve o cadastro ao padrão, sem duplicar", async () => {
    const t = setup();
    stubClerk();
    await t.action(internal.testLogins.seed, { password: PASSWORD });
    await t.run(async (ctx) => {
      const rh = await ctx.db
        .query("users")
        .withIndex("by_clerkId", (q) => q.eq("clerkId", "user_teste_rh"))
        .unique();
      await ctx.db.patch("users", rh!._id, {
        roles: ["admin"],
        permissionGrants: ["obras.read"],
        isActive: false,
      });
    });

    const calls = stubClerk(
      Object.fromEntries(testLogins().map((login) => [login.username, `user_${login.username}`]))
    );
    const result = await t.action(internal.testLogins.seed, { password: "outra-senha-456" });

    expect(result.every((login) => !login.created)).toBe(true);
    expect(calls.filter((call) => call.method === "POST")).toHaveLength(0);
    const patches = calls.filter((call) => call.method === "PATCH");
    expect(patches).toHaveLength(ROLES.length);
    expect(patches[0]?.body).toMatchObject({ password: "outra-senha-456" });

    const users = await t.run((ctx) => ctx.db.query("users").collect());
    expect(users).toHaveLength(ROLES.length);
    const rh = users.find((user) => user.username === "teste_rh");
    expect(rh?.roles).toEqual(["rh"]);
    expect(rh?.permissionGrants).toBeUndefined();
    expect(rh?.isActive).toBe(true);
  });

  test("recusa em produção (chave sk_live_) sem chamar o Clerk", async () => {
    vi.stubEnv("CLERK_SECRET_KEY", "sk_live_abc");
    const t = setup();
    const calls = stubClerk();

    expect(await t.query(internal.testLogins.enabled, {})).toBe(false);
    await expect(t.action(internal.testLogins.seed, { password: PASSWORD })).rejects.toThrow(
      /instância de desenvolvimento do Clerk/
    );
    expect(calls).toHaveLength(0);
    expect(await t.run((ctx) => ctx.db.query("users").collect())).toHaveLength(0);
  });

  test("recusa senha curta", async () => {
    const t = setup();
    const calls = stubClerk();

    expect(await t.query(internal.testLogins.enabled, {})).toBe(true);
    await expect(t.action(internal.testLogins.seed, { password: "curta" })).rejects.toThrow(
      /pelo menos 12 caracteres/
    );
    expect(calls).toHaveLength(0);
  });
});
