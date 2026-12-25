import { describe, expect, test } from "vitest";

import {
  DISCIPLINE_LABELS,
  disciplineLabel,
  disciplineOf,
  DISCIPLINES,
} from "../src/compras/disciplines";

describe("disciplinas", () => {
  test("a chave e o nome de cada uma voltam para ela mesma", () => {
    for (const discipline of DISCIPLINES) {
      expect(disciplineOf(discipline)).toBe(discipline);
      expect(disciplineOf(DISCIPLINE_LABELS[discipline])).toBe(discipline);
    }
  });

  test.each([
    ["Pressurização ", "pressurization"],
    ["Exaustão Mec.", "exhaust"],
    ["Chapéu Chinês", "exhaust"],
    ["AC com Equip", "ac"],
    ["AC Pesado", "ac"],
    ["VRF", "ac"],
    ["Infra AC - Studios", "ac_infra"],
    ["Tomada de Ar Ext.", "outside_air"],
    ["TAE", "outside_air"],
    ["Detecção", "fire_detection"],
    ["ELÉTRICA", "electrical"],
    ["Ar Condicionado - Áreas Comuns", "ac"],
    ["Infraestrutura de AC", "ac_infra"],
  ])("a aba %s é %s", (sheet, discipline) => {
    expect(disciplineOf(sheet)).toBe(discipline);
  });

  test("material e texto desconhecido não viram disciplina", () => {
    for (const text of ["Dutos", "Cobre", "Grelha", "Lavanderia", "Cálculo geral", "", null]) {
      expect(disciplineOf(text)).toBeNull();
    }
    expect(disciplineLabel("Dutos")).toBe("Dutos");
    expect(disciplineLabel("exhaust")).toBe("Exaustão");
  });
});
