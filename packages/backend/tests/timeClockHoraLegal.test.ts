import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../convex/_generated/api";
import { setup, withUser } from "./helpers";

const NOW = Date.parse("2026-03-10T10:00:00.000Z");
const ON_URL = "http://www.horalegalbrasil.mct.on.br/RelogioServidor.php";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("cron e aviso ao RH", () => {
  async function seed() {
    const t = setup();
    const hr = await withUser(t, { clerkId: "hr-1", name: "RH", roles: ["rh"] });
    const worker = await withUser(t, {
      clerkId: "worker-1",
      roles: ["qr_operator"],
      permissionGrants: ["ponto.registrar"],
    });
    return { t, hr, worker };
  }

  test("o cron grava a conferência e o painel mostra a situação", async () => {
    const { t, hr } = await seed();
    expect((await hr.query(api.timeClockHoraLegal.status, {})).alert).toBe("never");

    // Hora Legal 2 s à frente do servidor.
    vi.stubGlobal("fetch", async (url: string) =>
      url === ON_URL
        ? new Response(String(Math.floor((Date.now() + 2000) / 1000)), { status: 200 })
        : new Response("", { status: 500 })
    );
    await t.action(internal.timeClockHoraLegal.check, {});
    const status = await hr.query(api.timeClockHoraLegal.status, {});
    expect(status.alert).toBeNull();
    expect(status.toleranceMs).toBe(30_000);
    expect(status.last).toMatchObject({ status: "ok", source: "on_disho", checkedAt: NOW });
    // Relógio parado no teste: servidor − HLB = −2 s − meio segundo de resolução.
    expect(status.last?.serverOffsetMs).toBe(-2500);
    expect(status.worst?.serverOffsetMs).toBe(-2500);
  });

  test("falhas seguidas e diferença acima da tolerância viram aviso", async () => {
    const { t, hr, worker } = await seed();
    vi.stubGlobal("fetch", async () => new Response("", { status: 503 }));
    for (let i = 0; i < 2; i++) await t.action(internal.timeClockHoraLegal.check, {});
    expect((await hr.query(api.timeClockHoraLegal.status, {})).alert).toBeNull();
    await t.action(internal.timeClockHoraLegal.check, {});
    const failing = await hr.query(api.timeClockHoraLegal.status, {});
    expect(failing.alert).toBe("failing");
    expect(failing.consecutiveFailures).toBe(3);
    expect(failing.last?.error).toBe("Observatório Nacional: HTTP 503; NTP.br: HTTP 503");

    vi.stubGlobal("fetch", async () =>
      new Response(String(Math.floor((Date.now() - 40_000) / 1000)), { status: 200 })
    );
    await t.action(internal.timeClockHoraLegal.check, {});
    const over = await hr.query(api.timeClockHoraLegal.status, {});
    expect(over.alert).toBe("over_tolerance");
    expect(over.consecutiveFailures).toBe(0);
    expect(over.overToleranceCount).toBe(1);
    expect(over.recent.map((row) => row.status)).toEqual([
      "over_tolerance",
      "failed",
      "failed",
      "failed",
    ]);

    // Só quem vê o ponto.
    await expect(worker.query(api.timeClockHoraLegal.status, {})).rejects.toThrow();
  });

  test("hora do servidor para o app", async () => {
    const { worker } = await seed();
    expect(await worker.mutation(api.timeClockPunch.serverTime, {})).toBe(NOW);
  });
});
