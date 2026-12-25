import { describe, expect, test } from "vitest";

import { changeProblem, foundProblems, undescribedProblem, withNewProblem } from "./found-problems";
import type { ServiceVisit } from "./service-visits";

const visit = { clientId: "v1", answers: {}, equipment: {} } as unknown as ServiceVisit;

describe("problemas achados na visita", () => {
  test("o que ficou em branco some e não trava o check-out", () => {
    const opened = withNewProblem(visit, "a", "AC-01");
    expect(foundProblems(opened)).toEqual([]);
    expect(undescribedProblem(opened)).toBeUndefined();
    expect(withNewProblem(opened, "b").foundProblems?.map((problem) => problem.id)).toEqual(["b"]);
  });

  test("foto sem texto pede a descrição", () => {
    const photographed = changeProblem(withNewProblem(visit, "a"), "a", { photos: [{ file: "x.jpg" }] });
    expect(undescribedProblem(photographed)?.id).toBe("a");
    expect(undescribedProblem(changeProblem(photographed, "a", { description: "Vazando" }))).toBeUndefined();
  });

  test("visita guardada por uma versão antiga do app não tem o campo", () => {
    expect(foundProblems(visit)).toEqual([]);
    expect(changeProblem(visit, "a", { description: "x" }).foundProblems).toEqual([]);
  });
});
