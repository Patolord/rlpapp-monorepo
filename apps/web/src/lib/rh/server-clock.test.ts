import { describe, expect, test } from "vitest";
import { formatServerOffset, serverClockAlert, type ServerClockAlertInput } from "./server-clock";

const NOW = Date.parse("2026-03-10T12:00:00Z");
const base: ServerClockAlertInput = {
  alert: null,
  intervalMinutes: 60,
  toleranceMs: 30_000,
  consecutiveFailures: 0,
  last: { checkedAt: NOW - 30 * 60_000 },
  lastMeasured: { serverOffsetMs: 250 },
};

describe("relógio do REP-P", () => {
  test("diferença para mostrar", () => {
    expect(formatServerOffset(250)).toBe("+0,3 s");
    expect(formatServerOffset(-45_000)).toBe("−45 s");
    expect(formatServerOffset(0)).toBe("+0,0 s");
  });

  test("em dia: sem aviso", () => {
    expect(serverClockAlert(base, NOW)).toBeNull();
    // Antes da primeira conferência (logo depois do deploy) também não.
    expect(serverClockAlert({ ...base, alert: "never", last: null }, NOW)).toBeNull();
  });

  test("acima da tolerância, falhas seguidas e cron parado", () => {
    expect(
      serverClockAlert({ ...base, alert: "over_tolerance", lastMeasured: { serverOffsetMs: -45_000 } }, NOW)
    ).toMatch(/−45 s da Hora Legal Brasileira, acima do limite de 30 s/);
    expect(serverClockAlert({ ...base, alert: "failing", consecutiveFailures: 4 }, NOW)).toMatch(
      /últimas 4 conferências/
    );
    expect(serverClockAlert({ ...base, last: { checkedAt: NOW - 4 * 60 * 60_000 } }, NOW)).toMatch(
      /há mais de 3 horas/
    );
  });
});
