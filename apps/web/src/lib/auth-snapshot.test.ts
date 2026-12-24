import { beforeEach, describe, expect, test, vi } from "vitest";

import type { AuthSnapshot, LoadedClerk } from "./auth-snapshot";

const ANA = "user_ana";
const BIA = "user_bia";

function signedIn(id: string): LoadedClerk {
  return { loaded: true, status: "ready", user: { id }, session: { status: "active" } };
}
const signedOut: LoadedClerk = { loaded: true, status: "ready", user: null, session: null };

let store: Map<string, string>;
let mod: typeof import("./auth-snapshot");

beforeEach(async () => {
  store = new Map();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => store.set(key, value),
    removeItem: (key: string) => store.delete(key),
  });
  vi.resetModules();
  mod = await import("./auth-snapshot");
});

const server = (auth: AuthSnapshot) => vi.fn(async () => auth);
const offline = () =>
  vi.fn(async (): Promise<AuthSnapshot> => {
    throw new TypeError("Failed to fetch");
  });

describe("resolveClientAuth", () => {
  test("com o Clerk carregado não consulta o servidor", async () => {
    const fetchAuth = server({ userId: BIA, unavailable: false });
    const auth = await mod.resolveClientAuth(signedIn(ANA), fetchAuth);
    expect(auth).toEqual({ userId: ANA, unavailable: false });
    expect(fetchAuth).not.toHaveBeenCalled();
  });

  test("sair ou trocar de conta vale já na navegação seguinte", async () => {
    const fetchAuth = offline();
    await mod.resolveClientAuth(signedIn(ANA), fetchAuth);
    expect((await mod.resolveClientAuth(signedIn(BIA), fetchAuth)).userId).toBe(BIA);
    expect((await mod.resolveClientAuth(signedOut, fetchAuth)).userId).toBeNull();
    expect(store.size).toBe(0);
    // Sem rede depois de sair: não ressuscita a conta anterior.
    expect((await mod.resolveClientAuth(undefined, fetchAuth)).userId).toBeNull();
  });

  test.each<[string, LoadedClerk | undefined]>([
    ["ausente", undefined],
    ["carregando", { loaded: false, status: "loading" }],
    ["degradado", { ...signedOut, status: "degraded" }],
    ["trocando de sessão", { loaded: true, status: "ready", user: undefined, session: undefined }],
  ])("Clerk %s: pergunta ao servidor", async (_name, clerk) => {
    const fetchAuth = server({ userId: ANA, unavailable: false });
    expect((await mod.resolveClientAuth(clerk, fetchAuth)).userId).toBe(ANA);
    expect(fetchAuth).toHaveBeenCalledOnce();
  });

  test("resposta atrasada do servidor não desfaz a troca de conta", async () => {
    let answer = (_auth: AuthSnapshot) => {};
    const slow = () => new Promise<AuthSnapshot>((resolve) => (answer = resolve));
    const late = mod.resolveClientAuth(undefined, slow);
    await mod.resolveClientAuth(signedIn(BIA), offline());
    answer({ userId: ANA, unavailable: false });
    expect((await late).userId).toBe(BIA);
    expect(store.get("rlp-last-user-id")).toBe(BIA);
  });

  test("sessão pendente conta como fora da conta, como no servidor", async () => {
    const pending = { ...signedIn(ANA), session: { status: "pending" } };
    expect((await mod.resolveClientAuth(pending, offline())).userId).toBeNull();
  });

  test("sem rede e sem Clerk usa a última conta do aparelho", async () => {
    store.set("rlp-last-user-id", ANA);
    expect(await mod.resolveClientAuth(undefined, offline())).toEqual({
      userId: ANA,
      unavailable: true,
    });
  });

  test("Clerk indisponível no servidor não conta como saída", async () => {
    await mod.resolveClientAuth(signedIn(ANA), offline());
    const auth = await mod.resolveClientAuth(undefined, server({ userId: null, unavailable: true }));
    expect(auth.userId).toBe(ANA);
    expect(store.get("rlp-last-user-id")).toBe(ANA);
  });
});
