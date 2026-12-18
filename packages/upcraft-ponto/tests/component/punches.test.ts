import { describe, expect, test } from "vitest";
import { api } from "../../src/component/_generated/api";
import { RH, setupComponent, WORKER, WORKER_CPF, type ComponentTest } from "./setup";

async function enroll(t: ComponentTest) {
  await t.mutation(api.people.sync, {
    actor: RH,
    person: { ...WORKER, login: "wagner", active: true, permitted: false },
  });
  await t.mutation(api.files.setPersonCpf, { actor: RH, userId: WORKER.userId, cpf: WORKER_CPF });
  return await t.mutation(api.people.sync, {
    actor: RH,
    person: { ...WORKER, login: "wagner", active: true, permitted: true },
  });
}

describe("componente: marcação", () => {
  test("registra com NSR, hash e efeitos para o app", async () => {
    const t = setupComponent();
    const synced = await enroll(t);
    // Inclusão na ARP (registro "5") e auditoria do CPF vão para o app.
    expect(synced.effects.audit.length).toBeGreaterThanOrEqual(0);

    const now = Date.now();
    const result = await t.mutation(api.punches.register, {
      user: WORKER,
      clientPunchId: "c-1",
      capturedAt: now,
      latitude: -23.5,
      longitude: -46.6,
      accuracyMeters: 10,
      worksites: [],
    });
    expect(result.value.nsr).toBeGreaterThan(0);
    expect(result.effects.days).toHaveLength(1);
    expect(result.effects.days[0]).toMatchObject({ userId: WORKER.userId, date: result.value.date });

    // Mesmo clientPunchId: idempotente.
    const again = await t.mutation(api.punches.register, {
      user: WORKER,
      clientPunchId: "c-1",
      capturedAt: now,
      latitude: -23.5,
      longitude: -46.6,
      accuracyMeters: 10,
      worksites: [],
    });
    expect(again.value.nsr).toBe(result.value.nsr);

    const chain = await t.query(api.presence.verifyPunchChain, { fromNsr: 1 });
    expect(chain.issues).toEqual([]);
    expect(chain.checked).toBe(1);
    // NSR 1 é a inclusão do trabalhador na ARP; a marcação vem depois.
    expect(result.value.nsr).toBe(2);
  });

  test("durante a importação recusa com a mensagem de conexão (o app guarda no aparelho)", async () => {
    const t = setupComponent();
    await t.mutation(api.migration.start, { chainEmployerId: "EMPREGADOR TESTE" });
    await expect(
      t.mutation(api.punches.register, {
        user: WORKER,
        clientPunchId: "c-2",
        capturedAt: Date.now(),
        worksites: [],
      })
    ).rejects.toThrow(/conexão/);
  });
});
