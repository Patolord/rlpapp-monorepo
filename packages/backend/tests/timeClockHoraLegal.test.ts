import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../convex/_generated/api";
import {
  measureServerTime,
  parseHttpDate,
  parseUnixSecondsBody,
  SERVER_TIME_RETENTION_MS,
} from "../convex/model/hr/timeClockHoraLegal";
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

/**
 * Relógio local que anda 100 ms a cada leitura (ida e volta de 100 ms) e
 * fontes com a Hora Legal `hlbOffsetMs` à frente dele.
 */
function fakeNetwork(options: {
  hlbOffsetMs?: number;
  on?: "ok" | "down" | "garbage";
  ntp?: "ok" | "down";
}) {
  let clock = NOW;
  const now = () => {
    const value = clock;
    clock += 100;
    return value;
  };
  const hlb = () => clock + (options.hlbOffsetMs ?? 0);
  const calls: string[] = [];
  const fetchFn = async (url: string) => {
    calls.push(url);
    if (url === ON_URL) {
      if (options.on === "down") return new Response("erro", { status: 503 });
      const body = options.on === "garbage" ? "<html>" : String(Math.floor(hlb() / 1000));
      return new Response(body, { status: 200 });
    }
    if (options.ntp === "down") throw new TypeError("fetch failed");
    return new Response("<html/>", {
      status: 200,
      headers: { date: new Date(Math.floor(hlb() / 1000) * 1000).toUTCString() },
    });
  };
  return { now, fetchFn, calls };
}

describe("leitura da Hora Legal", () => {
  test("formatos das fontes", () => {
    expect(parseUnixSecondsBody("1797538671\n")).toBe(1797538671000);
    expect(parseUnixSecondsBody("<html>")).toBeNull();
    expect(parseHttpDate("Thu, 17 Dec 2026 20:16:15 GMT")).toBe(Date.parse("2026-12-17T20:16:15Z"));
    expect(parseHttpDate("ontem")).toBeNull();
    expect(parseHttpDate(null)).toBeNull();
  });

  test("Observatório Nacional: servidor dentro da tolerância", async () => {
    const net = fakeNetwork({ hlbOffsetMs: 0 });
    const reading = await measureServerTime(net.fetchFn, net.now);
    expect(reading.status).toBe("ok");
    expect(reading.source).toBe("on_disho");
    // Segundos truncados: o erro máximo é meia ida e volta + meio segundo.
    expect(Math.abs(reading.serverOffsetMs!)).toBeLessThanOrEqual(reading.uncertaintyMs!);
    expect(reading.uncertaintyMs).toBe(550);
    expect(reading.roundTripMs).toBe(100);
    expect(reading.error).toBeUndefined();
    // Três leituras do ON, nenhuma da reserva.
    expect(net.calls).toEqual([ON_URL, ON_URL, ON_URL]);
  });

  test("servidor 45 s atrasado: acima da tolerância", async () => {
    const net = fakeNetwork({ hlbOffsetMs: 45_000 });
    const reading = await measureServerTime(net.fetchFn, net.now);
    expect(reading.status).toBe("over_tolerance");
    expect(reading.serverOffsetMs).toBeLessThan(-44_000);
    expect(reading.serverOffsetMs).toBeGreaterThan(-46_000);
  });

  test("ON fora do ar: usa o NTP.br e anota a falha", async () => {
    const net = fakeNetwork({ on: "down" });
    const reading = await measureServerTime(net.fetchFn, net.now);
    expect(reading).toMatchObject({
      status: "ok",
      source: "ntp_br",
      error: "Observatório Nacional: HTTP 503",
    });
    // O ON falhou na primeira tentativa: não insiste.
    expect(net.calls.filter((url) => url === ON_URL)).toHaveLength(1);
  });

  test("as duas fontes falham: conferência sem leitura, nunca lança", async () => {
    const net = fakeNetwork({ on: "garbage", ntp: "down" });
    const reading = await measureServerTime(net.fetchFn, net.now);
    expect(reading).toMatchObject({
      status: "failed",
      error: "Observatório Nacional: resposta sem hora; NTP.br: fetch failed",
    });
    expect(reading.serverOffsetMs).toBeUndefined();
  });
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

  test("conferências mais velhas que o prazo de guarda são apagadas", async () => {
    const { t } = await seed();
    const record = (checkedAt: number) =>
      t.mutation(internal.timeClockHoraLegal.record, { checkedAt, status: "failed", error: "x" });
    await record(NOW - SERVER_TIME_RETENTION_MS - 60_000);
    await record(NOW - SERVER_TIME_RETENTION_MS + 60_000);
    // A próxima conferência apaga a que passou do prazo.
    await record(NOW);
    const rows = await t.run((ctx) => ctx.db.query("clockServerTimeChecks").take(10));
    expect(rows.map((row) => row.checkedAt)).toEqual([
      NOW - SERVER_TIME_RETENTION_MS + 60_000,
      NOW,
    ]);
  });

  test("hora do servidor para o app", async () => {
    const { worker } = await seed();
    expect(await worker.mutation(api.timeClockPunch.serverTime, {})).toBe(NOW);
  });
});
