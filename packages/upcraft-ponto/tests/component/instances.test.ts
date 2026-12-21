/**
 * Duas instâncias do componente no mesmo deployment (`app.use(ponto, { name })`
 * no app que o instala). Só verifica o isolamento: não define se cada instância
 * deve ser um estabelecimento, que é decisão em aberto.
 *
 * O convex-test precisa de um app raiz com `_generated`; aqui a raiz é o próprio
 * componente, e as duas instâncias são filhas dela com nomes diferentes.
 */

import { convexTest } from "convex-test";
import { componentsGeneric } from "convex/server";
import { describe, expect, test } from "vitest";
import type { api } from "../../src/component/_generated/api";
import schema from "../../src/component/schema";
import { runInPonto } from "../../src/test";
import { modules, RH, WORKER, WORKER_CPF } from "./setup";

type PontoApi = typeof api;
type Instance = "estabA" | "estabB";

const components = componentsGeneric() as unknown as Record<Instance, PontoApi>;

function setupTwoInstances() {
  const t = convexTest(schema, modules);
  t.registerComponent("estabA", schema, modules);
  t.registerComponent("estabB", schema, modules);
  return t;
}

type TwoInstances = ReturnType<typeof setupTwoInstances>;

async function enroll(t: TwoInstances, instance: Instance) {
  const ponto = components[instance];
  await t.mutation(ponto.people.sync, {
    actor: RH,
    person: { ...WORKER, login: "wagner", active: true, permitted: false },
  });
  await t.mutation(ponto.files.setPersonCpf, { actor: RH, userId: WORKER.userId, cpf: WORKER_CPF });
  await t.mutation(ponto.people.sync, {
    actor: RH,
    person: { ...WORKER, login: "wagner", active: true, permitted: true },
  });
}

async function punch(t: TwoInstances, instance: Instance, clientPunchId: string, capturedAt: number) {
  const result = await t.mutation(components[instance].punches.register, {
    user: WORKER,
    clientPunchId,
    capturedAt,
    latitude: -23.5,
    longitude: -46.6,
    accuracyMeters: 10,
    worksites: [],
  });
  return result.value.nsr;
}

const HOUR = 60 * 60 * 1000;

describe("componente: duas instâncias", () => {
  test("cada instância tem a sua sequência de NSR e a sua cadeia de hashes", async () => {
    const t = setupTwoInstances();
    await enroll(t, "estabA");
    await enroll(t, "estabB");
    const now = Date.now();

    // NSR 1 é a inclusão do trabalhador na ARP de cada instância.
    expect(await punch(t, "estabA", "a-1", now - 2 * HOUR)).toBe(2);
    expect(await punch(t, "estabA", "a-2", now - HOUR)).toBe(3);
    expect(await punch(t, "estabB", "b-1", now - HOUR)).toBe(2);

    const chainA = await t.query(components.estabA.presence.verifyPunchChain, { fromNsr: 1 });
    const chainB = await t.query(components.estabB.presence.verifyPunchChain, { fromNsr: 1 });
    expect(chainA).toMatchObject({ checked: 2, issues: [] });
    expect(chainB).toMatchObject({ checked: 1, issues: [] });
  });

  test("o que uma instância grava não aparece na outra nem na raiz", async () => {
    const t = setupTwoInstances();
    await enroll(t, "estabA");
    await punch(t, "estabA", "a-1", Date.now() - HOUR);

    const count = (name: string) =>
      runInPonto(
        t,
        async (ctx) => ({
          people: (await ctx.db.query("clockPeople").collect()).length,
          punches: (await ctx.db.query("clockPunches").collect()).length,
        }),
        name
      );

    expect(await count("estabA")).toEqual({ people: 1, punches: 1 });
    expect(await count("estabB")).toEqual({ people: 0, punches: 0 });
    const root = await t.run(async (ctx) => (await ctx.db.query("clockPunches").collect()).length);
    expect(root).toBe(0);
  });

  test("o mesmo clientPunchId em instâncias diferentes gera duas marcações", async () => {
    const t = setupTwoInstances();
    await enroll(t, "estabA");
    await enroll(t, "estabB");
    const at = Date.now() - HOUR;

    expect(await punch(t, "estabA", "mesmo-id", at)).toBe(2);
    expect(await punch(t, "estabB", "mesmo-id", at)).toBe(2);
    // Idempotente dentro da mesma instância.
    expect(await punch(t, "estabA", "mesmo-id", at)).toBe(2);
  });
});
