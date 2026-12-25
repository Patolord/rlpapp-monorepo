import type { ServiceVisit, VisitFoundProblem } from "@/lib/service-visits";

// Problemas que o técnico acha na visita e o escritório transforma em orçamento.

/** Mesmo limite do servidor. */
export const MAX_FOUND_PROBLEMS = 20;

export function newProblemId(): string {
  return `p-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

/** Aberto e deixado em branco: não vira problema nem trava o check-out. */
export function isBlankProblem(problem: VisitFoundProblem): boolean {
  return !problem.description.trim() && problem.photos.length === 0;
}

export function foundProblems(visit: ServiceVisit): VisitFoundProblem[] {
  return (visit.foundProblems ?? []).filter((problem) => !isBlankProblem(problem));
}

/** O problema que tem foto mas ainda não tem texto. */
export function undescribedProblem(visit: ServiceVisit): VisitFoundProblem | undefined {
  return foundProblems(visit).find((problem) => !problem.description.trim());
}

/** Acrescenta um problema em branco (no lugar dos que ficaram em branco antes). */
export function withNewProblem(visit: ServiceVisit, id: string, equipment?: string): ServiceVisit {
  return {
    ...visit,
    foundProblems: [...foundProblems(visit), { id, equipment, description: "", stopped: false, photos: [] }],
  };
}

export function changeProblem(
  visit: ServiceVisit,
  id: string,
  patch: Partial<VisitFoundProblem>
): ServiceVisit {
  return {
    ...visit,
    foundProblems: (visit.foundProblems ?? []).map((problem) => (problem.id === id ? { ...problem, ...patch } : problem)),
  };
}
