/**
 * Normalização de telefone brasileiro para cruzar o WhatsApp (Chatwoot)
 * com clientes e contatos do rlpapp. Aceita `+55`, DDD, com/sem 9º dígito
 * e qualquer pontuação; a chave canônica é E.164 sem `+` (55 + DDD + número).
 */

export function digitsOnly(value: string): string {
  return value.replace(/\D/g, "");
}

/** Número com código de país explícito (`+` ou `00`) que não é o 55. */
function isForeignNumber(phone: string): boolean {
  const trimmed = phone.trim();
  const digits = digitsOnly(trimmed);
  const international = trimmed.startsWith("+") || digits.startsWith("00");
  if (!international) return false;
  return !(digits.startsWith("00") ? digits.slice(2) : digits).startsWith("55");
}

/**
 * Dígitos nacionais (DDD + número), sem o 55. `null` se não der para
 * reconhecer um celular ou fixo brasileiro.
 */
export function nationalBrazilianDigits(phone: string): string | null {
  if (isForeignNumber(phone)) return null;
  let digits = digitsOnly(phone);
  if (!digits) return null;
  if (digits.startsWith("00")) digits = digits.slice(2);
  if (digits.startsWith("55") && digits.length >= 12) digits = digits.slice(2);
  if (digits.startsWith("0") && digits.length >= 11) digits = digits.slice(1);
  if (digits.length === 10 || digits.length === 11) return digits;
  return null;
}

/**
 * Celular antigo de 8 dígitos: começava com 6, 7, 8 ou 9 e ganhou o 9 na
 * frente. Fixos começam com 2 a 5 e nunca ganham nem perdem o 9.
 */
function isLegacyMobileNumber(subscriber: string): boolean {
  return subscriber.length === 8 && /^[6-9]/.test(subscriber);
}

function withNinthDigit(national: string): string | null {
  if (national.length !== 10 || !isLegacyMobileNumber(national.slice(2))) return null;
  return `${national.slice(0, 2)}9${national.slice(2)}`;
}

function withoutNinthDigit(national: string): string | null {
  if (national.length !== 11 || national[2] !== "9") return null;
  const subscriber = national.slice(3);
  if (!isLegacyMobileNumber(subscriber)) return null;
  return `${national.slice(0, 2)}${subscriber}`;
}

/** Chave canônica: 55 + DDD + número (com 9º dígito no celular antigo). */
export function canonicalBrazilianPhone(phone: string): string | null {
  const national = nationalBrazilianDigits(phone);
  if (!national) return null;
  return `55${withNinthDigit(national) ?? national}`;
}

/**
 * Variantes com as quais um mesmo número aparece: com/sem 55, com/sem 9º
 * dígito (só celular), só DDD+número. Serve para comparar dois valores sem
 * exigir o mesmo formato.
 */
export function brazilianPhoneKeys(phone: string): string[] {
  const national = nationalBrazilianDigits(phone);
  if (!national) {
    const raw = digitsOnly(phone);
    if (!raw) return [];
    // Estrangeiro só casa com ele mesmo, nunca com os dígitos de um número do Brasil.
    return [isForeignNumber(phone) ? `+${raw.replace(/^00/, "")}` : raw];
  }
  const keys = new Set<string>();
  const add = (value: string) => {
    if (value) keys.add(value);
  };
  add(national);
  add(`55${national}`);
  const variant = withNinthDigit(national) ?? withoutNinthDigit(national);
  if (variant) {
    add(variant);
    add(`55${variant}`);
  }
  return [...keys];
}

const EXTENSION = /\b(?:ramal|ram|ext|r)\b\.?\s*:?\s*\d+/gi;

/**
 * Os números de um campo de telefone escrito à mão: "(11) 3333-4444 / 98888-7777",
 * "11 3333-4444 ramal 12". O ramal sai; o número sem DDD herda o DDD do anterior.
 */
export function phoneNumbersIn(value: string): string[] {
  const numbers: string[] = [];
  let areaCode: string | null = null;
  for (const piece of value.split(/[/,;|\n]|\s+(?:e|ou)\s+/i)) {
    const phone = piece.replace(EXTENSION, "").trim();
    const digits = digitsOnly(phone);
    if (!digits) continue;
    if (areaCode && (digits.length === 8 || digits.length === 9) && !phone.startsWith("+")) {
      numbers.push(`${areaCode}${digits}`);
      continue;
    }
    numbers.push(phone);
    areaCode = nationalBrazilianDigits(phone)?.slice(0, 2) ?? null;
  }
  return numbers;
}

export function phonesMatch(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false;
  const keysA = new Set(phoneNumbersIn(a).flatMap(brazilianPhoneKeys));
  if (keysA.size === 0) return false;
  return phoneNumbersIn(b)
    .flatMap(brazilianPhoneKeys)
    .some((key) => keysA.has(key));
}
