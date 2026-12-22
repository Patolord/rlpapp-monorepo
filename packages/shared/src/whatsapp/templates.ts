/** Variáveis de um modelo de mensagem do WhatsApp: `{{1}}` ou `{{cliente}}`. */
const VARIABLE = /\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g;

/** Na ordem em que aparecem, sem repetir. */
export function templateVariables(body: string): string[] {
  return [...new Set([...body.matchAll(VARIABLE)].map((match) => match[1] as string))];
}

/** A Meta recusa quebra de linha, tabulação e espaços seguidos dentro de uma variável. */
export function normalizeTemplateValue(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

/** Troca as variáveis preenchidas; a que falta continua entre chaves. */
export function renderTemplate(body: string, values: Record<string, string>): string {
  const filled = new Map(Object.entries(values));
  return body.replace(
    VARIABLE,
    (placeholder, name: string) => normalizeTemplateValue(filled.get(name) ?? "") || placeholder
  );
}

/** `aviso_de_visita` → "Aviso de visita"; variável numerada → "Campo 1". */
export function templateLabel(name: string): string {
  if (/^\d+$/.test(name)) return `Campo ${name}`;
  const words = name.replace(/_+/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}
