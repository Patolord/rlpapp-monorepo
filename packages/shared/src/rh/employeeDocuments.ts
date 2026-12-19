/**
 * Documentos e vínculo da ficha do funcionário (RH → Funcionários): o que a
 * folha da Diretoria já controla (PIS, RG, CTPS, CLT ou pró-labore), com as
 * validações que o web e o backend compartilham.
 */

/**
 * Vínculo: CLT, sócio (pró-labore) ou PJ. Só CLT entra na folha mensal; ficha
 * sem vínculo informado conta como CLT (os cadastros anteriores ao campo).
 */
export const EMPLOYMENT_TYPES = ["clt", "pro_labore", "pj"] as const;

export type EmploymentType = (typeof EMPLOYMENT_TYPES)[number];

export const EMPLOYMENT_TYPE_LABELS: Record<EmploymentType, string> = {
  clt: "CLT",
  pro_labore: "Sócio / Pró-labore",
  pj: "PJ",
};

/** Vínculo da ficha, com o padrão dos cadastros anteriores ao campo. */
export function employmentTypeOf(type: EmploymentType | null | undefined): EmploymentType {
  return type ?? "clt";
}

/** Entra na folha mensal (e nos encargos): só CLT. Sócio e PJ ficam fora. */
export function entersPayroll(type: EmploymentType | null | undefined): boolean {
  return employmentTypeOf(type) === "clt";
}

/** Siglas das UFs, para a CTPS. */
export const BRAZIL_STATES = [
  "AC", "AL", "AM", "AP", "BA", "CE", "DF", "ES", "GO", "MA", "MG", "MS", "MT", "PA",
  "PB", "PE", "PI", "PR", "RJ", "RN", "RO", "RR", "RS", "SC", "SE", "SP", "TO",
] as const;

export function onlyDigits(value: string): string {
  return value.replace(/\D/g, "");
}

/** PIS/PASEP/NIT: 11 dígitos, o último é o dígito verificador. */
export function isValidPis(value: string): boolean {
  const digits = onlyDigits(value);
  if (digits.length !== 11 || /^(\d)\1{10}$/.test(digits)) return false;
  const weights = [3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
  const sum = weights.reduce((total, weight, index) => total + weight * Number(digits[index]), 0);
  const check = 11 - (sum % 11);
  return (check >= 10 ? 0 : check) === Number(digits[10]);
}

/** 000.00000.00-0 */
export function formatPis(value: string | null | undefined): string | null {
  if (!value) return null;
  const digits = onlyDigits(value);
  if (digits.length !== 11) return value;
  return `${digits.slice(0, 3)}.${digits.slice(3, 8)}.${digits.slice(8, 10)}-${digits.slice(10)}`;
}
