/**
 * PMOC (Plano de Manutenção, Operação e Controle): atividades, periodicidades
 * e a conta de quais atividades vencem em cada mês do plano.
 */

export type PmocFrequency = "monthly" | "bimonthly" | "quarterly" | "four_monthly" | "semiannual" | "annual";

export const PMOC_FREQUENCY_LABELS: Record<PmocFrequency, string> = {
  monthly: "Mensal",
  bimonthly: "Bimestral",
  quarterly: "Trimestral",
  four_monthly: "Quadrimestral",
  semiannual: "Semestral",
  annual: "Anual",
};

export const PMOC_FREQUENCY_MONTHS: Record<PmocFrequency, number> = {
  monthly: 1,
  bimonthly: 2,
  quarterly: 3,
  four_monthly: 4,
  semiannual: 6,
  annual: 12,
};

export type PmocActivity = { id: string; label: string; frequency: PmocFrequency };

/** Resultado de uma atividade num equipamento. */
export type PmocResult = "yes" | "no" | "na";

export const PMOC_RESULT_LABELS: Record<PmocResult, string> = { yes: "Sim", no: "Não", na: "N/A" };

/** As atividades do formulário de PMOC que a RLP já usa, todas mensais como lá. */
export const DEFAULT_PMOC_ACTIVITIES: PmocActivity[] = [
  "Verificar tensão de alimentação",
  "Verificar e, se necessário, substituir terminais e contatos elétricos",
  "Verificar e regular termostato",
  "Aplicação de bactericida",
  "Verificar e limpar rotores e hélices dos ventiladores",
  "Verificar e corrigir vibrações e ruídos anormais",
  "Verificar e, se necessário, corrigir vazamento de ar, refrigerante e óleo",
  "Limpeza de filtros",
  "Verificar e, se necessário, corrigir vazamento de água",
  "Verificar e, se necessário, corrigir isolamentos térmicos dos gabinetes",
  "Verificar e ajustar parafusos de fixação dos componentes",
  "Verificar corrente de trabalho",
  "Medir diferencial de pressão",
  "Limpar painel frontal",
  "Desobstruir dreno",
  "Limpeza de condensador",
  "Lavagem das serpentinas evaporadoras",
  "Lavagem das serpentinas dos condensadores",
  "Verificar, limpar e desamassar serpentinas do evaporador e do condensador",
  "Verificar vedação dos painéis do gabinete do aparelho",
].map((label, index) => ({ id: `a${index + 1}`, label, frequency: "monthly" }));

// ---------------------------------------------------------------------------
// Competências ("2026-12")
// ---------------------------------------------------------------------------

const COMPETENCE = /^(\d{4})-(0[1-9]|1[0-2])$/;

export function isCompetence(value: string): boolean {
  return COMPETENCE.test(value);
}

function monthIndex(competence: string): number {
  const match = COMPETENCE.exec(competence);
  if (!match) throw new Error(`Competência inválida: ${competence}`);
  return Number(match[1]) * 12 + Number(match[2]) - 1;
}

export function addMonths(competence: string, months: number): string {
  const total = monthIndex(competence) + months;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, "0")}`;
}

/** Competências de `from` a `to`, inclusive (vazia se invertidas). */
export function competencesBetween(from: string, to: string): string[] {
  const count = monthIndex(to) - monthIndex(from) + 1;
  return Array.from({ length: Math.max(count, 0) }, (_, index) => addMonths(from, index));
}

export function competenceLabel(competence: string): string {
  const [year, month] = competence.split("-");
  return `${month}/${year}`;
}

/**
 * Atividades de uma competência. A primeira visita do plano faz todas; depois,
 * cada uma volta no seu intervalo, contado do primeiro mês.
 */
export function activitiesDue(
  activities: readonly PmocActivity[],
  startCompetence: string,
  competence: string
): PmocActivity[] {
  const elapsed = monthIndex(competence) - monthIndex(startCompetence);
  if (elapsed < 0) return [];
  return activities.filter((activity) => elapsed % PMOC_FREQUENCY_MONTHS[activity.frequency] === 0);
}

/**
 * A visita tem o que conferir? Num mês sem atividade prevista (ou num plano sem
 * equipamento) ela se conclui com o relatório do que foi feito, sem conferência.
 */
export function hasChecksDue(
  activities: readonly PmocActivity[],
  equipment: readonly unknown[]
): boolean {
  return activities.length > 0 && equipment.length > 0;
}
