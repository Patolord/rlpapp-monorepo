import { describe, expect, test } from "vitest";

import { emptyWeekDraft, parseDayDraft, parseWeekDraft, toWeekDraft } from "./work-schedule-draft";

const commercial = { entry1: "08:00", exit1: "12:00", entry2: "13:12", exit2: "18:00", freeLunch: false };

describe("rascunho do horário", () => {
  test("dia vazio é folga; um ou dois períodos", () => {
    expect(parseDayDraft({ entry1: "", exit1: " ", entry2: "", exit2: "", freeLunch: true })).toEqual({
      day: null,
      error: null,
    });
    expect(parseDayDraft(commercial).day).toEqual({
      periods: [
        { startMinute: 480, endMinute: 720 },
        { startMinute: 792, endMinute: 1080 },
      ],
      freeLunch: false,
    });
    // Almoço livre sem intervalo não vale.
    expect(parseDayDraft({ ...commercial, entry2: "", exit2: "", freeLunch: true }).day).toEqual({
      periods: [{ startMinute: 480, endMinute: 720 }],
      freeLunch: false,
    });
  });

  test("aponta o que falta ou não fecha", () => {
    expect(parseDayDraft({ ...commercial, exit1: "" }).error).toMatch(/saída 1/);
    expect(parseDayDraft({ ...commercial, exit2: "" }).error).toMatch(/nenhuma das duas/);
    expect(parseDayDraft({ ...commercial, entry1: "25:00" }).error).toMatch(/inválido/);
    expect(parseDayDraft({ ...commercial, entry2: "11:00" }).error).toMatch(/entrada 2/);
  });

  test("semana: erro com o dia e ida e volta", () => {
    const week = emptyWeekDraft();
    expect(parseWeekDraft(week).error).toMatch(/pelo menos um dia/);
    week[1] = commercial;
    week[4] = { ...commercial, exit1: "" };
    const broken = parseWeekDraft(week);
    expect(broken.days).toBeNull();
    expect(broken.error).toBe("5ª feira: preencha a entrada 1 e a saída 1");
    expect(broken.errors[4]).not.toBeNull();
    week[4] = commercial;
    const ok = parseWeekDraft(week);
    expect(ok.error).toBeNull();
    expect(toWeekDraft(ok.days!)).toEqual(week);
  });
});
