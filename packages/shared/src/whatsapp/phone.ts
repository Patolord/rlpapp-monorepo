/**
 * Normalização de telefone brasileiro para cruzar o WhatsApp (Chatwoot)
 * com clientes e contatos do rlpapp. Aceita `+55`, DDD, com/sem 9º dígito
 * e qualquer pontuação; a chave canônica é E.164 sem `+` (55 + DDD + número).
 */

export function digitsOnly(value: string): string {
  return value.replace(/\D/g, "");
}

/**
 * Dígitos nacionais (DDD + número), sem o 55. `null` se não der para
 * reconhecer um celular ou fixo brasileiro.
 */
export function nationalBrazilianDigits(phone: string): string | null {
  let digits = digitsOnly(phone);
  if (!digits) return null;
  if (digits.startsWith("00")) digits = digits.slice(2);
  if (digits.startsWith("55") && digits.length >= 12) digits = digits.slice(2);
  if (digits.startsWith("0") && digits.length >= 11) digits = digits.slice(1);
  if (digits.length === 10 || digits.length === 11) return digits;
  return null;
}

/** Chave canônica: 55 + DDD + número (com 9º dígito no celular quando der). */
export function canonicalBrazilianPhone(phone: string): string | null {
  const national = nationalBrazilianDigits(phone);
  if (!national) return null;
  if (national.length === 10) {
    const withNinth = `${national.slice(0, 2)}9${national.slice(2)}`;
    return `55${withNinth}`;
  }
  return `55${national}`;
}

/**
 * Variantes com as quais um mesmo número aparece: com/sem 55, com/sem 9º
 * dígito, só DDD+número. Serve para comparar dois valores sem exigir o
 * mesmo formato.
 */
export function brazilianPhoneKeys(phone: string): string[] {
  const national = nationalBrazilianDigits(phone);
  if (!national) {
    const raw = digitsOnly(phone);
    return raw ? [raw] : [];
  }
  const keys = new Set<string>();
  const add = (value: string) => {
    if (value) keys.add(value);
  };
  add(national);
  add(`55${national}`);
  if (national.length === 10) {
    const withNinth = `${national.slice(0, 2)}9${national.slice(2)}`;
    add(withNinth);
    add(`55${withNinth}`);
  }
  if (national.length === 11 && national[2] === "9") {
    const withoutNinth = `${national.slice(0, 2)}${national.slice(3)}`;
    add(withoutNinth);
    add(`55${withoutNinth}`);
  }
  return [...keys];
}

export function phonesMatch(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false;
  const keysA = new Set(brazilianPhoneKeys(a));
  if (keysA.size === 0) return false;
  return brazilianPhoneKeys(b).some((key) => keysA.has(key));
}
