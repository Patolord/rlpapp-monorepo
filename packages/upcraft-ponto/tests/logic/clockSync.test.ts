import { describe, expect, test } from "vitest";
import {
  assessOfflineClock,
  deviceClockSample,
  formatClockDifference,
  HORA_LEGAL_TOLERANCE_MS,
  offsetFromRoundTrip,
  preferClockSample,
  type DeviceClockSample,
  type OfflineClockEvidence,
} from "../../src/logic/clockSync";

const T = Date.parse("2026-03-10T07:00:00-03:00");
const MIN = 60_000;
const HOUR = 60 * MIN;

describe("diferença por ida e volta", () => {
  test("hora em milissegundos: meio da ida e volta", () => {
    // Aparelho 2 s atrasado, 400 ms de ida e volta.
    expect(offsetFromRoundTrip({ sentAt: 1000, receivedAt: 1400, remoteAt: 3200 })).toEqual({
      offsetMs: 2000,
      uncertaintyMs: 200,
    });
  });

  test("hora em segundos inteiros (Observatório Nacional): soma meia resolução", () => {
    // O servidor respondeu "1773136800" (truncado): a hora real está em [s, s + 1).
    const seconds = Math.floor(T / 1000);
    const reading = offsetFromRoundTrip({
      sentAt: T + 100,
      receivedAt: T + 300,
      remoteAt: seconds * 1000,
      remoteResolutionMs: 1000,
    });
    expect(reading).toEqual({ offsetMs: 300, uncertaintyMs: 600 });
  });

  test("leituras sem sentido não viram diferença", () => {
    expect(offsetFromRoundTrip({ sentAt: 10, receivedAt: 5, remoteAt: 7 })).toBeNull();
    expect(offsetFromRoundTrip({ sentAt: 0, receivedAt: Number.NaN, remoteAt: 7 })).toBeNull();
  });
});

describe("medição do aparelho", () => {
  const base = { runtimeId: "r1", sentElapsedMs: 5000, receivedElapsedMs: 5300 };

  test("aparelho atrasado 90 s", () => {
    const sample = deviceClockSample({
      ...base,
      sentAt: T,
      receivedAt: T + 300,
      serverAt: T + 90_150,
    });
    expect(sample).toMatchObject({
      offsetMs: 90_000,
      uncertaintyMs: 150,
      measuredAt: T + 150,
      elapsedMs: 5150,
      serverAt: T + 90_150,
    });
  });

  test("ida e volta lenta (fila do cliente sem rede) não serve", () => {
    expect(
      deviceClockSample({
        ...base,
        receivedElapsedMs: 25_000,
        sentAt: T,
        receivedAt: T + 20_000,
        serverAt: T + 10_000,
      })
    ).toBeNull();
  });

  test("relógio do aparelho mexido no meio: vale o monotônico, mais longo", () => {
    const sample = deviceClockSample({
      ...base,
      receivedElapsedMs: 5000 + 4000,
      sentAt: T,
      receivedAt: T + 200,
      serverAt: T,
    });
    expect(sample?.uncertaintyMs).toBe(2000);
  });

  test("qual medição guardar", () => {
    const sample = (patch: Partial<DeviceClockSample>): DeviceClockSample => ({
      offsetMs: 1000,
      uncertaintyMs: 100,
      serverAt: T,
      measuredAt: T,
      elapsedMs: 0,
      runtimeId: "r1",
      ...patch,
    });
    const current = sample({});
    expect(preferClockSample(null, current)).toBe(current);
    // Mais nova e parecida: troca.
    const fresh = sample({ uncertaintyMs: 150, elapsedMs: MIN });
    expect(preferClockSample(current, fresh)).toBe(fresh);
    // Bem menos precisa e concordando: fica a atual.
    const sloppy = sample({ uncertaintyMs: 3000, offsetMs: 1500, elapsedMs: MIN });
    expect(preferClockSample(current, sloppy)).toBe(current);
    // ... a menos que a atual já esteja velha.
    expect(preferClockSample(current, { ...sloppy, elapsedMs: 11 * MIN })).not.toBe(current);
    // Discorda (o relógio do aparelho mudou): troca.
    const changed = sample({ uncertaintyMs: 3000, offsetMs: HOUR, elapsedMs: MIN });
    expect(preferClockSample(current, changed)).toBe(changed);
    // Outra execução do app: troca.
    const other = sample({ runtimeId: "r2", uncertaintyMs: 4000 });
    expect(preferClockSample(current, other)).toBe(other);
  });
});

describe("marcação sem internet", () => {
  /**
   * Cenário: o app conferiu o relógio às 06:50 (aparelho `offset` ms
   * atrasado), marcou às 07:00 reais e enviou às 09:00 reais, na mesma
   * execução, com o aparelho dormindo metade do tempo (o monotônico anda menos).
   */
  function scenario(options: {
    offset: number;
    /** Hora do aparelho na marcação (padrão: a real menos o offset). */
    capturedAt?: number;
    /** Diferença no envio (padrão: a mesma). */
    sendOffset?: number;
    sameRun?: boolean;
    sampleRun?: string;
    noSample?: boolean;
  }) {
    const realCapture = T;
    const realSend = T + 2 * HOUR;
    const capturedAt = options.capturedAt ?? realCapture - options.offset;
    const evidence: OfflineClockEvidence = {
      runtimeId: "r1",
      capturedElapsedMs: 10 * MIN,
      sentAt: realSend - (options.sendOffset ?? options.offset),
      // Dormiu: só 1 h de monotônico em 2 h reais.
      sentElapsedMs: 10 * MIN + HOUR,
      sentRuntimeId: options.sameRun === false ? "r2" : "r1",
      sample: options.noSample
        ? undefined
        : {
            offsetMs: options.offset,
            uncertaintyMs: 200,
            serverAt: realCapture - 10 * MIN,
            elapsedMs: 0,
            runtimeId: options.sampleRun ?? "r1",
          },
    };
    // Chegada ao servidor 1 s depois do envio (latência).
    return assessOfflineClock({ capturedAt, receivedAt: realSend + 1000, evidence });
  }

  test("app antigo: não conferido, sem estimativa", () => {
    expect(assessOfflineClock({ capturedAt: T, receivedAt: T + HOUR })).toEqual({
      status: "unverified",
      reason: "no_evidence",
      estimatedAt: null,
      deviceSkewMs: null,
      uncertaintyMs: null,
      earliestAt: null,
      latestAt: T + HOUR,
    });
    // Referência malformada vale como nenhuma.
    expect(
      assessOfflineClock({
        capturedAt: T,
        receivedAt: T + HOUR,
        evidence: {
          runtimeId: "",
          capturedElapsedMs: 0,
          sentAt: T,
          sentElapsedMs: 0,
          sentRuntimeId: "r1",
        },
      }).reason
    ).toBe("no_evidence");
  });

  test("relógio certo: conferido, estimativa igual à hora do aparelho", () => {
    const check = scenario({ offset: 0 });
    expect(check.status).toBe("ok");
    expect(check.reason).toBeNull();
    expect(check.estimatedAt).toBe(T);
    expect(check.deviceSkewMs).toBe(0);
    expect(check.uncertaintyMs).toBe(200);
    // A marcação fica entre a conferência (+ monotônico) e o envio (− monotônico).
    expect(check.earliestAt).toBe(T);
    expect(check.latestAt).toBe(T + HOUR + 1000);
  });

  test("dentro da tolerância de 30 s: conferido", () => {
    expect(scenario({ offset: 25_000 }).status).toBe("ok");
  });

  test("aparelho 5 min atrasado o tempo todo: divergente, hora real estimada", () => {
    const check = scenario({ offset: 5 * MIN });
    expect(check.status).toBe("skewed");
    expect(check.estimatedAt).toBe(T);
    expect(check.deviceSkewMs).toBe(-5 * MIN);
  });

  test("relógio atrasado 1 h só para marcar e acertado antes do envio: mexido", () => {
    // Conferência e envio com o relógio certo; a marcação diz 06:00 (mas a
    // conferência foi às 06:50 e o monotônico prova que já eram 07:00).
    const check = scenario({ offset: 0, capturedAt: T - HOUR });
    expect(check.status).toBe("changed");
    expect(check.reason).toBe("out_of_bounds");
    expect(check.estimatedAt).toBe(T);
    expect(check.deviceSkewMs).toBe(-HOUR);
  });

  test("relógio adiantado só para marcar: mexido (não cabe antes do envio)", () => {
    const check = scenario({ offset: 0, capturedAt: T + 90 * MIN });
    expect(check.status).toBe("changed");
    expect(check.estimatedAt).toBe(T + HOUR + 1000);
  });

  test("relógio mudou depois da marcação: vale a conferência", () => {
    // Certo na marcação, acertado 3 h para trás antes do envio.
    const check = scenario({ offset: 0, sendOffset: 3 * HOUR });
    expect(check.status).toBe("ok");
    expect(check.reason).toBe("clock_changed");
    expect(check.estimatedAt).toBe(T);
  });

  test("relógio mudou antes da marcação: vale a diferença do envio", () => {
    // Conferido certo às 06:50; depois alguém atrasou o relógio 3 h; a
    // marcação e o envio saem com ele atrasado.
    const check = scenario({ offset: 0, capturedAt: T - 3 * HOUR, sendOffset: 3 * HOUR });
    expect(check.status).toBe("skewed");
    expect(check.reason).toBe("clock_changed");
    expect(check.estimatedAt).toBe(T + 1000);
    expect(check.uncertaintyMs).toBeNull();
  });

  test("relógio mudou e as duas leituras cabem: não conferido", () => {
    // App reaberto (sem monotônico entre os pontos): limites largos.
    const check = scenario({
      offset: 0,
      sendOffset: 20 * MIN,
      sameRun: false,
      sampleRun: "r0",
    });
    expect(check.status).toBe("unverified");
    expect(check.reason).toBe("ambiguous");
    expect(check.estimatedAt).toBeNull();
    expect(check.earliestAt).toBe(T - 10 * MIN);
    expect(check.latestAt).toBe(T + 2 * HOUR + 1000);
  });

  test("sem conferência antes: só a divergência vale", () => {
    const fine = scenario({ offset: 0, noSample: true });
    expect(fine.status).toBe("unverified");
    expect(fine.reason).toBe("no_reference");
    // A estimativa inclui a latência da rede.
    expect(fine.estimatedAt).toBe(T + 1000);
    const late = scenario({ offset: 10 * MIN, noSample: true });
    expect(late.status).toBe("skewed");
    expect(late.reason).toBe("no_reference");
    expect(late.deviceSkewMs).toBe(-10 * MIN - 1000);
  });

  test("a tolerância padrão é a da Hora Legal", () => {
    expect(HORA_LEGAL_TOLERANCE_MS).toBe(30_000);
    expect(scenario({ offset: 31_000 }).status).toBe("skewed");
  });
});

test("diferença de relógio para mostrar", () => {
  expect(formatClockDifference(40_000)).toBe("+40 s");
  expect(formatClockDifference(-125_000)).toBe("−2 min 05 s");
  expect(formatClockDifference(3 * HOUR + 5 * MIN)).toBe("+3 h 05 min");
});
