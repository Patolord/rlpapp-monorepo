import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  canRequestMissed,
  MISSED_REQUEST_MAX_AGE_DAYS_DEFAULT,
  missedRequestMaxAgeError,
} from "@rlpapp/shared/rh/missedRequests";
import { api } from "../convex/_generated/api";
import { setup, withUser } from "./helpers";

/** Horário esquecido: justificativa, prazo e contador do mês. */

const DAY = "2026-03-10";
const WHY = "Esqueci o celular no carro";
const POS = { latitude: -23.5290093, longitude: -46.6738077 };

function setClock(date: string, label: string) {
  vi.setSystemTime(Date.parse(`${date}T${label}:00-03:00`));
}
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  setClock(DAY, "12:00");
});
afterEach(() => {
  vi.useRealTimers();
});

async function seed() {
  const t = setup();
  const worker = await withUser(t, {
    clerkId: "worker-1",
    name: "Edilson Bispo",
    roles: ["qr_operator"],
    permissionGrants: ["ponto.registrar"],
  });
  const other = await withUser(t, {
    clerkId: "worker-2",
    name: "Ana Lima",
    roles: ["qr_operator"],
    permissionGrants: ["ponto.registrar"],
  });
  const hr = await withUser(t, { clerkId: "hr-1", name: "RH", roles: ["rh"] });
  const userId = await t.run(async (ctx) => {
    const user = await ctx.db
      .query("users")
      .withIndex("by_clerkId", (q) => q.eq("clerkId", "worker-1"))
      .unique();
    return user!._id;
  });
  return { t, worker, other, hr, userId };
}

describe("regras do horário esquecido (shared)", () => {
  test("prazo conta em dias de calendário até hoje", () => {
    expect(canRequestMissed("2026-03-05", DAY, 5)).toBe(true);
    expect(canRequestMissed("2026-03-04", DAY, 5)).toBe(false);
    expect(canRequestMissed(DAY, DAY, 3)).toBe(true);
    expect(canRequestMissed("2026-03-11", DAY, 3)).toBe(false);
    // Virada de mês.
    expect(canRequestMissed("2026-02-27", "2026-03-02", 3)).toBe(true);
  });

  test("prazo só vale de 3 a 7 dias inteiros", () => {
    expect(missedRequestMaxAgeError(3)).toBeNull();
    expect(missedRequestMaxAgeError(7)).toBeNull();
    expect(missedRequestMaxAgeError(2)).toMatch(/3 a 7/);
    expect(missedRequestMaxAgeError(8)).toMatch(/3 a 7/);
    expect(missedRequestMaxAgeError(4.5)).toMatch(/3 a 7/);
  });
});

describe("timeClock: justificativa obrigatória", () => {
  test("horário informado sem justificativa é recusado", async () => {
    const { worker } = await seed();
    const input = { date: DAY, role: "entrada" as const, minute: 7 * 60 };
    await expect(
      worker.mutation(api.timeClockPunch.requestMissed, { ...input, reason: "   " })
    ).rejects.toThrow(/justificativa/);
    await expect(
      worker.mutation(api.timeClockPunch.requestMissed, { ...input, reason: "x".repeat(501) })
    ).rejects.toThrow(/muito longa/);
    await worker.mutation(api.timeClockPunch.requestMissed, { ...input, reason: `  ${WHY} ` });
  });

  test("o RH vê a justificativa do pedido", async () => {
    const { worker, hr } = await seed();
    await worker.mutation(api.timeClockPunch.requestMissed, {
      date: DAY,
      role: "entrada",
      minute: 7 * 60,
      reason: WHY,
    });
    const [pending] = await hr.query(api.timeClock.listPendingMissed, {});
    expect(pending).toMatchObject({ note: WHY, origin: "app_manual" });
  });

  test("horário esquecido junto com a marcação sem justificativa fica de fora", async () => {
    const { worker, hr } = await seed();
    const receipt = await worker.mutation(api.timeClockPunch.register, {
      clientPunchId: "sem-justificativa",
      capturedAt: Date.now(),
      ...POS,
      missed: [{ role: "entrada", minute: 7 * 60 }],
    });
    // A marcação entra; o horário esquecido não, e o comprovante avisa.
    expect(receipt).toMatchObject({ duplicate: false, missedNotSent: 1 });
    expect(await hr.query(api.timeClock.listPendingMissed, {})).toEqual([]);

    setClock(DAY, "12:30");
    const withReason = await worker.mutation(api.timeClockPunch.register, {
      clientPunchId: "com-justificativa",
      capturedAt: Date.now(),
      ...POS,
      missed: [{ role: "entrada", minute: 7 * 60 }],
      missedReason: WHY,
    });
    expect(withReason.missedNotSent).toBe(0);
    const pending = await hr.query(api.timeClock.listPendingMissed, {});
    expect(pending).toEqual([expect.objectContaining({ origin: "app_prompt", note: WHY })]);
  });
});

describe("timeClock: prazo do horário esquecido", () => {
  test(`padrão de ${MISSED_REQUEST_MAX_AGE_DAYS_DEFAULT} dias, configurável de 3 a 7`, async () => {
    const { worker, hr } = await seed();
    const ask = (date: string) =>
      worker.mutation(api.timeClockPunch.requestMissed, {
        date,
        role: "entrada",
        minute: 7 * 60,
        reason: WHY,
      });

    expect((await hr.query(api.timeClock.getTimeClockSettings, {})).missedRequestMaxAgeDays).toBe(
      MISSED_REQUEST_MAX_AGE_DAYS_DEFAULT
    );
    await ask("2026-03-05");
    await expect(ask("2026-03-04")).rejects.toThrow(/até 5 dias atrás/);

    await expect(
      hr.mutation(api.timeClock.updateTimeClockSettings, { missedRequestMaxAgeDays: 45 })
    ).rejects.toThrow(/3 a 7/);
    await hr.mutation(api.timeClock.updateTimeClockSettings, { missedRequestMaxAgeDays: 7 });
    await ask("2026-03-03");
    await expect(ask("2026-03-02")).rejects.toThrow(/até 7 dias atrás/);

    await hr.mutation(api.timeClock.updateTimeClockSettings, { missedRequestMaxAgeDays: 3 });
    await expect(ask("2026-03-06")).rejects.toThrow(/até 3 dias atrás/);
    const mine = await worker.query(api.timeClockPunch.myDays, { from: "2026-03-01", to: DAY, today: DAY });
    expect(mine.missedRequestMaxAgeDays).toBe(3);
  });

  test("depois do prazo o RH ainda inclui o horário", async () => {
    const { hr, userId } = await seed();
    await hr.mutation(api.timeClock.includeMissed, {
      userId,
      date: "2026-02-01",
      role: "entrada",
      minute: 7 * 60,
      reason: "Pessoa trouxe a folha de presença da obra",
    });
    const day = await hr.query(api.timeClock.getPersonDay, { userId, date: "2026-02-01", today: DAY });
    expect(day.requests).toEqual([expect.objectContaining({ status: "approved", origin: "rh" })]);
  });
});

describe("timeClock: esquecimentos no mês", () => {
  test("conta por pessoa, sem os desfeitos, e avisa no pedido pendente", async () => {
    const { worker, other, hr, userId } = await seed();
    const ask = (who: typeof worker, date: string, role: "entrada" | "saida", minute: number) =>
      who.mutation(api.timeClockPunch.requestMissed, { date, role, minute, reason: WHY });

    setClock("2026-03-09", "20:00");
    await ask(worker, "2026-03-09", "entrada", 7 * 60);
    await ask(worker, "2026-03-09", "saida", 17 * 60);
    const canceled = await ask(worker, "2026-03-08", "entrada", 7 * 60);
    await worker.mutation(api.timeClockPunch.cancelRequest, { requestId: canceled });
    setClock(DAY, "12:00");
    await ask(worker, DAY, "entrada", 7 * 60);
    await ask(other, DAY, "entrada", 7 * 60 + 10);
    // Um recusado conta; um incluído pelo RH também.
    const pending = await hr.query(api.timeClock.listPendingMissed, {});
    const first = pending.find((request) => request.date === "2026-03-09" && request.role === "saida")!;
    await hr.mutation(api.timeClock.reviewMissed, {
      requestId: first._id,
      revision: first.revision,
      approve: false,
      note: "Saiu antes, conferido na obra",
    });
    await hr.mutation(api.timeClock.includeMissed, {
      userId,
      date: "2026-03-02",
      role: "saida",
      minute: 17 * 60,
      reason: "Folha de presença",
    });
    // Mês anterior não entra.
    await hr.mutation(api.timeClock.includeMissed, {
      userId,
      date: "2026-02-27",
      role: "saida",
      minute: 17 * 60,
      reason: "Folha de presença",
    });

    const month = await hr.query(api.timeClock.getMonthMissedCounts, { year: 2026, month: 3 });
    expect(month.people).toEqual([
      {
        userId,
        personName: "Edilson Bispo",
        total: 4,
        days: 3,
        informed: 3,
        rejected: 1,
        pending: 2,
        includedByRh: 1,
      },
      expect.objectContaining({ personName: "Ana Lima", total: 1, informed: 1, pending: 1 }),
    ]);

    const now = await hr.query(api.timeClock.listPendingMissed, {});
    expect(
      Object.fromEntries(now.map((request) => [`${request.personName} ${request.date} ${request.role}`, request.monthMissedCount]))
    ).toEqual({
      [`Edilson Bispo ${DAY} entrada`]: 4,
      "Edilson Bispo 2026-03-09 entrada": 4,
      [`Ana Lima ${DAY} entrada`]: 1,
    });
  });
});
