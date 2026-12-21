import { describe, expect, test } from "vitest";
import { DEFAULT_FORMS, formatAnswer, missingAnswers } from "../src/manutencao/serviceOrders";
import { activitiesDue, addMonths, competencesBetween, type PmocActivity } from "../src/manutencao/pmoc";

describe("formulários da OS", () => {
  const questions = DEFAULT_FORMS[0]!.questions;

  test("aponta só as obrigatórias sem resposta", () => {
    const answers = questions
      .filter((q) => q.id !== "tensao" && q.kind !== "photo")
      .map((q) => ({ questionId: q.id, text: "yes" }));
    expect(missingAnswers(questions, answers).map((q) => q.id)).toEqual(["tensao"]);
    expect(missingAnswers(questions, [...answers, { questionId: "tensao", text: "  " }])).toHaveLength(1);
  });

  test("ids não se repetem dentro de um formulário", () => {
    for (const form of DEFAULT_FORMS) {
      expect(new Set(form.questions.map((q) => q.id)).size).toBe(form.questions.length);
    }
  });

  test("formata a resposta conforme a pergunta", () => {
    expect(formatAnswer(questions[0]!, { questionId: "limpeza", text: "no" })).toBe("Não");
    expect(formatAnswer(questions[0]!, undefined)).toBe("Sem resposta");
  });
});

describe("PMOC", () => {
  const activities: PmocActivity[] = [
    { id: "m", label: "Mensal", frequency: "monthly" },
    { id: "t", label: "Trimestral", frequency: "quarterly" },
    { id: "a", label: "Anual", frequency: "annual" },
  ];

  test("a primeira visita faz tudo e cada atividade volta no seu intervalo", () => {
    const due = (competence: string) => activitiesDue(activities, "2026-11", competence).map((a) => a.id);
    expect(due("2026-10")).toEqual([]);
    expect(due("2026-11")).toEqual(["m", "t", "a"]);
    expect(due("2026-12")).toEqual(["m"]);
    expect(due("2027-02")).toEqual(["m", "t"]);
    expect(due("2027-11")).toEqual(["m", "t", "a"]);
  });

  test("competências atravessam o ano", () => {
    expect(addMonths("2026-12", 1)).toBe("2027-01");
    expect(competencesBetween("2026-11", "2027-02")).toEqual(["2026-11", "2026-12", "2027-01", "2027-02"]);
    expect(competencesBetween("2027-02", "2026-11")).toEqual([]);
  });
});
