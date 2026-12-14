import { describe, expect, test } from "vitest";
import {
  LIVE_LOCATION_MAX_STRETCH_MS,
  LIVE_LOCATION_NOTICE,
  LIVE_LOCATION_OFF_LABEL,
  LIVE_LOCATION_STALE_MS,
  endOfBrtDay,
  formatLocationAge,
  liveLocationAge,
  liveLocationDeadline,
  sharesLocationWhen,
  startOfBrtDay,
} from "../src/rh/liveLocation";

const at = (label: string) => Date.parse(`${label}-03:00`);

describe("localização em serviço", () => {
  test("só quem está trabalhando compartilha", () => {
    expect(sharesLocationWhen("on_site")).toBe(true);
    for (const status of ["absent", "lunch", "away", "left"] as const) {
      expect(sharesLocationWhen(status)).toBe(false);
    }
  });

  test("dia civil de Brasília", () => {
    expect(startOfBrtDay(at("2026-03-10T00:00:00"))).toBe(at("2026-03-10T00:00:00"));
    expect(startOfBrtDay(at("2026-03-10T23:59:59"))).toBe(at("2026-03-10T00:00:00"));
    // 01:00 UTC ainda é a véspera em Brasília.
    expect(startOfBrtDay(Date.parse("2026-03-11T01:00:00Z"))).toBe(at("2026-03-10T00:00:00"));
    expect(endOfBrtDay(at("2026-03-10T08:00:00"))).toBe(at("2026-03-11T00:00:00"));
  });

  test("o prazo é de 6 horas e nunca passa da meia-noite", () => {
    const morning = at("2026-03-10T07:02:00");
    expect(liveLocationDeadline(morning)).toBe(morning + LIVE_LOCATION_MAX_STRETCH_MS);
    expect(liveLocationDeadline(at("2026-03-10T20:30:00"))).toBe(at("2026-03-11T00:00:00"));
    expect(liveLocationDeadline(at("2026-03-10T18:00:00"))).toBe(at("2026-03-11T00:00:00"));
  });

  test("idade da posição", () => {
    const now = at("2026-03-10T10:00:00");
    expect(liveLocationAge(now - 60_000, now)).toBe("fresh");
    expect(liveLocationAge(now - LIVE_LOCATION_STALE_MS, now)).toBe("fresh");
    expect(liveLocationAge(now - LIVE_LOCATION_STALE_MS - 1, now)).toBe("stale");
    expect(formatLocationAge(now - 20_000, now)).toBe("agora");
    expect(formatLocationAge(now - 4 * 60_000, now)).toBe("há 4 min");
    expect(formatLocationAge(now - 60 * 60_000, now)).toBe("há 1 h");
    expect(formatLocationAge(now - 70 * 60_000, now)).toBe("há 1 h 10 min");
    // Relógio do aparelho adiantado não vira idade negativa.
    expect(formatLocationAge(now + 90_000, now)).toBe("agora");
  });

  test("o aviso cobre o que a pessoa precisa saber antes de compartilhar", () => {
    const titles = LIVE_LOCATION_NOTICE.items.map((item) => item.title);
    expect(titles).toEqual([
      "Quando",
      "O que fica guardado",
      "Parada automática",
      "Quem vê",
      "Como você percebe",
      "Seus direitos",
    ]);
    expect(Object.keys(LIVE_LOCATION_OFF_LABEL).sort()).toEqual([
      "limit_reached",
      "not_enabled",
      "not_in_service",
      "notice_pending",
    ]);
  });
});
