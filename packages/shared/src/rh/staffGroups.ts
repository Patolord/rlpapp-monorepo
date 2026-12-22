/**
 * Equipes do quadro de funcionários da RLP. Cada equipe tem padrões próprios
 * de benefícios na folha mensal (conferidos na planilha FOLHA_DE_PAGTO 2026):
 *
 * - Obra: cesta básica, vale-alimentação e vale-transporte por dia trabalhado.
 * - Manutenção: equipe de manutenção predial e de equipamentos, com os mesmos
 *   padrões de obra.
 * - Escritório: cesta básica e vale-alimentação por dia; vale-transporte só
 *   para quem usa transporte público (engenheiros e gerentes ficam com
 *   passagem zero).
 *
 * Sócios não são uma equipe: entram pelo vínculo "Sócio / Pró-labore"
 * (employeeDocuments) e ficam fora da folha CLT.
 *
 * Os padrões só preenchem o cadastro; cada funcionário pode ser ajustado
 * individualmente (uma gerente sem vale-alimentação, por exemplo).
 */
export const STAFF_GROUPS = ["obra", "manutencao", "escritorio"] as const;

export type StaffGroup = (typeof STAFF_GROUPS)[number];

/** Cadastros anteriores à equipe eram todos de obra. */
export const DEFAULT_STAFF_GROUP: StaffGroup = "obra";

export const STAFF_GROUP_LABELS: Record<StaffGroup, string> = {
  obra: "Obra",
  manutencao: "Manutenção",
  escritorio: "Escritório",
};

export const STAFF_GROUP_DESCRIPTIONS: Record<StaffGroup, string> = {
  obra: "Cesta básica, vale-alimentação e vale-transporte por dia trabalhado.",
  manutencao:
    "Cesta básica, vale-alimentação e vale-transporte por dia trabalhado.",
  escritorio:
    "Cesta básica e vale-alimentação por dia; zere a passagem de quem não usa transporte público.",
};

/** Passagem diária padrão (ida e volta) em centavos. */
export const DEFAULT_DAILY_TRANSIT_CENTS = 2140;
/** Dias úteis padrão no mês para vale-transporte e vale-refeição. */
export const DEFAULT_TRANSPORT_FOOD_DAYS = 22;

export type StaffGroupPayrollDefaults = {
  receivesFoodBasket: boolean;
  dailyTransitCents: number;
  defaultTransportFoodDays: number;
};

export const STAFF_GROUP_PAYROLL_DEFAULTS: Record<
  StaffGroup,
  StaffGroupPayrollDefaults
> = {
  obra: {
    receivesFoodBasket: true,
    dailyTransitCents: DEFAULT_DAILY_TRANSIT_CENTS,
    defaultTransportFoodDays: DEFAULT_TRANSPORT_FOOD_DAYS,
  },
  manutencao: {
    receivesFoodBasket: true,
    dailyTransitCents: DEFAULT_DAILY_TRANSIT_CENTS,
    defaultTransportFoodDays: DEFAULT_TRANSPORT_FOOD_DAYS,
  },
  escritorio: {
    receivesFoodBasket: true,
    dailyTransitCents: DEFAULT_DAILY_TRANSIT_CENTS,
    defaultTransportFoodDays: DEFAULT_TRANSPORT_FOOD_DAYS,
  },
};

export function isStaffGroup(value: unknown): value is StaffGroup {
  return (
    typeof value === "string" && (STAFF_GROUPS as readonly string[]).includes(value)
  );
}
