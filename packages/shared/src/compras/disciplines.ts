/**
 * Disciplinas em que a RLP divide orçamento e compras: uma lista só, para que o
 * comprado de uma obra possa ser comparado com o orçado. Segue as abas da
 * planilha orçamentária; material ou serviço ("Dutos", "Cobre", "Grelha") não é
 * disciplina, porque atende a várias.
 *
 * Grava-se a chave; o nome em português pode mudar sem mexer nos dados.
 */

export const DISCIPLINES = [
  "ac",
  "ac_infra",
  "exhaust",
  "pressurization",
  "outside_air",
  "fire_detection",
  "electrical",
  "general",
] as const;

export type Discipline = (typeof DISCIPLINES)[number];

export const DISCIPLINE_LABELS: Record<Discipline, string> = {
  ac: "AC com equipamentos",
  ac_infra: "Infra AC",
  exhaust: "Exaustão",
  pressurization: "Pressurização",
  outside_air: "Tomada de ar externo",
  fire_detection: "Detecção de incêndio",
  electrical: "Elétrica",
  general: "Geral da obra",
};

/** Como cada disciplina aparece nas abas dos orçamentos; vale a primeira que casar. */
const NAME_PATTERNS: readonly (readonly [RegExp, Discipline])[] = [
  [/pressuriza/, "pressurization"],
  [/tomada de ar|\btae\b|ar externo/, "outside_air"],
  [/detec/, "fire_detection"],
  [/\binfra/, "ac_infra"],
  [/\bac\b|ar condicionado|split|\bvrf\b|climatiza/, "ac"],
  [/exaust|coifa|chapeu/, "exhaust"],
  [/eletric/, "electrical"],
  [/^geral\b/, "general"],
];

/**
 * A disciplina de um texto: a chave, o nome ou a aba de um orçamento ("Infra AC
 * - Studios"). `null` quando não dá para saber, para que o gasto sem disciplina
 * continue à vista em vez de cair em "Geral da obra".
 */
export function disciplineOf(text: string | null | undefined): Discipline | null {
  const name = (text ?? "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
  if (!name) return null;
  const key = DISCIPLINES.find((discipline) => discipline === name);
  return key ?? NAME_PATTERNS.find(([pattern]) => pattern.test(name))?.[1] ?? null;
}

/** O nome para mostrar; um texto antigo fora da lista aparece como foi escrito. */
export function disciplineLabel(value: string): string {
  const discipline = disciplineOf(value);
  return discipline ? DISCIPLINE_LABELS[discipline] : value;
}
