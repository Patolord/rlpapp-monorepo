import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { internal } from "../../src/component/_generated/api";
import { aggregateManDays, derivePosition } from "../../src/component/model/timeClock";
import {
  measureServerTime,
  parseHttpDate,
  parseUnixSecondsBody,
  SERVER_TIME_RETENTION_MS,
} from "../../src/component/model/timeClockHoraLegal";
import {
  BULK_MIN_PEOPLE,
  informedTimeSignals,
  type InformedTime,
} from "../../src/component/model/timeClockIntegrity";
import { dueReminderKinds } from "../../src/component/model/timeClockReminders";
import {
  buildPunchHash,
  classifyGeofence,
  distanceMeters,
  isDuplicatePunch,
  isPunchPhotoType,
  punchHashPayload,
} from "../../src/logic/punch";
import { sha256Hex } from "../../src/logic/sha256";
import { setupComponent } from "./setup";

const NOW = Date.parse("2026-03-10T10:00:00.000Z");
const ON_URL = "http://www.horalegalbrasil.mct.on.br/RelogioServidor.php";
const OBRA = { latitude: -23.5290093, longitude: -46.6738077, radiusMeters: 500 };
// Segunda-feira, 23/11/2026, em Brasília (UTC-3).
const brt = (hour: number, minute = 0, day = 23) => Date.UTC(2026, 10, day, hour + 3, minute);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("timeClock lib", () => {
  test("posição atual vem da última marcação e da obra dentro da cerca", () => {
    const p = (punchedAt: number, inside: boolean) => ({
      punchedAt,
      projectId: "obra-a",
      projectName: "Obra A",
      geofenceStatus: inside ? ("inside" as const) : ("outside" as const),
    });
    expect(derivePosition([], "absent").status).toBe("absent");
    expect(derivePosition([p(1, true)], "on_site")).toMatchObject({
      status: "on_site",
      projectId: "obra-a",
      locationExact: true,
    });
    expect(derivePosition([p(1, true), p(2, false)], "lunch")).toMatchObject({
      status: "lunch",
      projectId: "obra-a",
      locationExact: false,
    });
  });

  test("homem-dia conta uma vez por pessoa e data", () => {
    const aggregate = aggregateManDays([
      { date: "2026-01-14", userId: "u1", personName: "Ana", projectId: "a", projectName: "A" },
      { date: "2026-01-14", userId: "u1", personName: "Ana", projectId: "b", projectName: "B" },
      { date: "2026-01-15", userId: "u1", personName: "Ana", projectId: "b", projectName: "B" },
      { date: "2026-01-15", userId: "u2", personName: "Bruno" },
    ]);
    expect(aggregate.totalManDays).toBe(3);
    expect(aggregate.uniquePeople).toBe(2);
    expect(aggregate.uniqueProjects).toBe(2);
    expect(aggregate.byPerson[0]).toMatchObject({ userId: "u1", totalDays: 2 });
    expect(aggregate.byProject.find((row) => row.projectId === undefined)?.totalManDays).toBe(1);
  });
});

describe("ponto: sinais de horário informado", () => {
  const item = (userId: string, date: string, minute: number, origin: InformedTime["origin"] = "rh") =>
    ({ userId, date, role: "saida", minute, origin }) as InformedTime;

  test("o mesmo horário incluído pelo RH para várias pessoas no mesmo dia", () => {
    const informed = ["a", "b", "c"].map((userId) => item(userId, "2026-03-10", 17 * 60));
    const counts = new Map([
      ["a", 80],
      ["b", 80],
      ["c", 80],
    ]);
    expect(BULK_MIN_PEOPLE).toBe(3);
    expect(informedTimeSignals(informed, counts)).toEqual([
      {
        kind: "same_time_bulk",
        userIds: ["a", "b", "c"],
        role: "saida",
        minute: 17 * 60,
        dates: ["2026-03-10"],
        count: 3,
        share: null,
      },
    ]);
    // Pela pessoa (no app), o mesmo horário no mesmo dia não é inclusão em massa.
    expect(
      informedTimeSignals(
        informed.map((entry) => ({ ...entry, origin: "app_manual" as const })),
        counts
      )
    ).toEqual([]);
  });

  test("poucos horários informados ou horários diferentes não viram sinal", () => {
    const counts = new Map([["a", 80]]);
    const varied = ["2026-03-02", "2026-03-03", "2026-03-04", "2026-03-05", "2026-03-06"].map(
      (date, index) => item("a", date, 17 * 60 + index * 7, "app_manual")
    );
    // 5 informados sobre 85: abaixo da proporção, e nenhum horário se repete.
    expect(informedTimeSignals(varied, counts)).toEqual([]);
    // Sem marcações, 3 informados ainda não bastam para a proporção.
    expect(informedTimeSignals(varied.slice(0, 3), new Map())).toEqual([]);
  });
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

describe("lembretes do ponto: regra", () => {
  const settings = {
    entryReminderTime: "08:00",
    exitReminderTime: "18:00",
    reminderWeekdays: [1, 2, 3, 4, 5],
  };
  const none = { entrada: null, saida: null };

  test("sai no horário e até 1 h depois, uma vez por dia", () => {
    expect(dueReminderKinds(settings, none, brt(7, 55))).toEqual([]);
    expect(dueReminderKinds(settings, none, brt(8, 0))).toEqual(["entrada"]);
    expect(dueReminderKinds(settings, none, brt(8, 59))).toEqual(["entrada"]);
    expect(dueReminderKinds(settings, none, brt(9, 0))).toEqual([]);
    expect(dueReminderKinds(settings, { entrada: "2026-11-23", saida: null }, brt(8, 5))).toEqual([]);
    expect(dueReminderKinds(settings, { entrada: "2026-11-22", saida: null }, brt(8, 5))).toEqual([
      "entrada",
    ]);
    expect(dueReminderKinds(settings, none, brt(18, 5))).toEqual(["saida"]);
  });

  test("respeita os dias da semana e o lembrete desligado", () => {
    // 22/11/2026 é domingo.
    expect(dueReminderKinds(settings, none, brt(8, 5, 22))).toEqual([]);
    expect(
      dueReminderKinds({ ...settings, reminderWeekdays: [0] }, none, brt(8, 5, 22))
    ).toEqual(["entrada"]);
    expect(dueReminderKinds({ ...settings, entryReminderTime: null }, none, brt(8, 5))).toEqual([]);
  });
});

describe("timeClockPunch lib", () => {
  test("sha256 bate com os vetores conhecidos", () => {
    expect(sha256Hex("")).toBe(
      "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
    );
    expect(sha256Hex("abc")).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
    );
    // Entrada maior que um bloco (56+ bytes) exercita o padding em dois blocos.
    expect(sha256Hex("abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq")).toBe(
      "248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1"
    );
  });

  test("hash do comprovante é determinístico e muda com o NSR", () => {
    const input = {
      nsr: 7,
      employerId: "RLP",
      personId: "user1",
      cpf: "12345678909",
      punchedAt: Date.UTC(2026, 0, 14, 10, 0, 0),
    };
    expect(punchHashPayload(input)).toBe("7|RLP|user1|12345678909|2026-01-14T10:00:00.000Z");
    expect(buildPunchHash(input)).toBe(buildPunchHash({ ...input }));
    expect(buildPunchHash(input)).not.toBe(buildPunchHash({ ...input, nsr: 8 }));
    expect(buildPunchHash(input)).toMatch(/^[0-9a-f]{64}$/);
  });

  test("distância e classificação de cerca", () => {
    expect(distanceMeters(OBRA.latitude, OBRA.longitude, OBRA.latitude, OBRA.longitude)).toBe(0);
    // ~1 km ao norte.
    const far = { latitude: OBRA.latitude + 0.009, longitude: OBRA.longitude };
    expect(distanceMeters(far.latitude, far.longitude, OBRA.latitude, OBRA.longitude)).toBeGreaterThan(
      900
    );

    const fences = [
      { id: "a", ...OBRA },
      { id: "b", latitude: -23.6, longitude: -46.7, radiusMeters: 200 },
    ];
    expect(classifyGeofence(OBRA, fences)).toMatchObject({ status: "inside", worksite: { id: "a" } });
    expect(classifyGeofence(far, fences)).toMatchObject({
      status: "outside",
      worksite: { id: "a" },
    });
    expect(classifyGeofence(null, fences).status).toBe("not_controlled");
    expect(classifyGeofence(OBRA, []).status).toBe("not_controlled");
  });

  test("só formatos raster valem como foto da marcação", () => {
    expect(isPunchPhotoType("image/jpeg")).toBe(true);
    expect(isPunchPhotoType("image/png; charset=binary")).toBe(true);
    expect(isPunchPhotoType("image/svg+xml")).toBe(false);
    expect(isPunchPhotoType(undefined)).toBe(false);
  });

  test("janela de repetição", () => {
    const now = Date.now();
    expect(isDuplicatePunch(now - 30_000, now, 1)).toBe(true);
    expect(isDuplicatePunch(now - 90_000, now, 1)).toBe(false);
    expect(isDuplicatePunch(null, now, 1)).toBe(false);
    expect(isDuplicatePunch(now - 1, now, 0)).toBe(false);
  });
});

describe("Hora Legal: guarda", () => {
  test("conferências mais velhas que o prazo de guarda são apagadas", async () => {
    const t = setupComponent();
    const record = (checkedAt: number) =>
      t.mutation(internal.horaLegal.record, { checkedAt, status: "failed", error: "x" });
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
});
