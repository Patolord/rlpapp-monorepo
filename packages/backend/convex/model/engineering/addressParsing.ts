// Lê o endereço que a pessoa digitou na obra, em texto livre, e separa o que a
// busca de coordenadas precisa: rua, número, bairro, cidade, UF e CEP. O que
// não ajuda a achar o lugar (torre, andar, conjunto, sala) é descartado.

export type ParsedAddress = {
  /** O texto todo, limpo: sem CEP, sem complemento, abreviações por extenso. */
  text: string;
  /** Logradouro, sem o número ("Alameda Lorena"); vazio quando o texto é só o CEP. */
  street: string;
  /** Número da porta; `null` para "s/n", para km de rodovia ou quando não há. */
  number: string | null;
  /** Bairro e o que mais vier entre o número e a cidade, na ordem digitada. */
  localities: string[];
  /** Só é conhecida quando o texto traz a UF logo depois dela. */
  city: string | null;
  /** UF em maiúsculas ("SP"). */
  state: string | null;
  /** CEP com 8 dígitos, sem hífen. */
  cep: string | null;
};

const STATES = new Set([
  "AC", "AL", "AP", "AM", "BA", "CE", "DF", "ES", "GO", "MA", "MT", "MS", "MG", "PA",
  "PB", "PR", "PE", "PI", "RJ", "RN", "RS", "RO", "RR", "SC", "SP", "SE", "TO",
]);

const CEP = /\b(\d{2})\.?(\d{3})-?(\d{3})\b/;

/** Tipo de logradouro abreviado no começo da rua. */
const STREET_TYPES: Array<[RegExp, string]> = [
  [/^r\.?\s+/i, "Rua "],
  [/^av\.?\s+/i, "Avenida "],
  [/^al\.?\s+/i, "Alameda "],
  [/^rod\.?\s+/i, "Rodovia "],
  [/^estr?\.?\s+/i, "Estrada "],
  [/^p[cç]a?\.?\s+/i, "Praça "],
  [/^(tv|trav)\.?\s+/i, "Travessa "],
  [/^lg\.?\s+/i, "Largo "],
  [/^vd\.?\s+/i, "Viaduto "],
];

/** Abreviações comuns no meio do nome da rua ou do bairro (sempre com ponto). */
const NAME_ABBREVIATIONS: Array<[RegExp, string]> = [
  [/\bdr\.\s*/gi, "Doutor "],
  [/\bprof\.\s*/gi, "Professor "],
  [/\beng\.\s*/gi, "Engenheiro "],
  [/\bbrig\.\s*/gi, "Brigadeiro "],
  [/\bpres\.\s*/gi, "Presidente "],
  [/\bcel\.\s*/gi, "Coronel "],
  [/\bgen\.\s*/gi, "General "],
  [/\bmal\.\s*/gi, "Marechal "],
  [/\bcap\.\s*/gi, "Capitão "],
  [/\bsen\.\s*/gi, "Senador "],
  [/\bdep\.\s*/gi, "Deputado "],
  [/\bsta\.\s*/gi, "Santa "],
  [/\bsto\.\s*/gi, "Santo "],
  [/\bjd\.\s*/gi, "Jardim "],
  [/\bvl\.\s*/gi, "Vila "],
  [/\bpq\.\s*/gi, "Parque "],
];

/** Complemento com identificador ("conj 51", "torre A", "4º andar"), em qualquer ponto. */
const INLINE_COMPLEMENT =
  /\s*\b(?:\d+\s*[ºo°ª]?\s*(?:andar|pavimento)|(?:conj|cj|conjunto|sala|sl|apto|ap|apartamento|loja|lj|bloco|bl|torre|andar|casa|galp[aã]o|box|unidade)\.?\s*(?:\d+[a-z]?|[a-z])(?![\p{L}\d]))/giu;

/** Trecho que é só complemento ou ponto de referência: sai inteiro. */
const COMPLEMENT_SEGMENT =
  /^(?:torre|bloco|andar|conjunto|conj|cj|sala|loja|apto|apartamento|galp[aã]o|edif[ií]cio|edif|ed|pr[eé]dio|condom[ií]nio|cond|piso|t[eé]rreo|subsolo|cobertura|fundos|frente|sobreloja|mezanino|pr[oó]ximo|em frente|ao lado|esquina|esq|altura|ref|refer[eê]ncia)(?![\p{L}\d])/iu;

const SEGMENT_SEPARATOR = /\s*[,;|]\s*|\s+[-–—]\s*|\s*[-–—]\s+|\s*\/\s*/;

function tidy(text: string): string {
  return text
    .replace(/\s+/g, " ")
    .replace(/^[\s.,;:-]+|[\s,;:-]+$/g, "")
    .trim();
}

function expandNames(text: string): string {
  let expanded = text;
  for (const [pattern, full] of NAME_ABBREVIATIONS) expanded = expanded.replace(pattern, full);
  return tidy(expanded);
}

function expandStreet(street: string): string {
  for (const [pattern, full] of STREET_TYPES) {
    if (pattern.test(street)) return expandNames(street.replace(pattern, full));
  }
  return expandNames(street);
}

/** "São Paulo-SP" e "São Paulo SP" viram dois trechos; os demais ficam como estão. */
function splitTrailingState(segment: string): string[] {
  const match = /^(.*\S)\s*[-\s]\s*([A-Za-z]{2})$/.exec(segment);
  if (!match) return [segment];
  const [, place, state] = match;
  // Em minúsculas pode ser uma palavra ("de", "ap"): só vale a sigla escrita como sigla.
  return state === state.toUpperCase() && STATES.has(state) ? [place, state] : [segment];
}

/** Tira o número do fim da rua ("Avenida 9 de Julho 2000") ou do meio de um trecho sem vírgulas. */
function splitStreetNumber(segment: string): { street: string; number: string | null; rest: string } {
  // Só o tipo e um número ("Rua 7") é o nome da rua, não rua e número.
  const atEnd = /^(\S+\s+.*\S)\s+(\d{1,6}[A-Za-z]?)$/.exec(segment);
  if (atEnd) return { street: atEnd[1], number: atEnd[2], rest: "" };
  // "Rua Funchal 418 São Paulo", mas não "Rua 25 de Março" nem "Avenida 23 de Maio".
  const inMiddle = /^(\D+?\s\D+?)\s+(\d{1,6}[A-Za-z]?)\s+(\D+)$/.exec(segment);
  if (inMiddle && !/^d[aeo]s?\s/i.test(inMiddle[3])) {
    return { street: inMiddle[1], number: inMiddle[2], rest: inMiddle[3] };
  }
  return { street: segment, number: null, rest: "" };
}

export function parseAddress(raw: string): ParsedAddress | null {
  let text = raw.replace(/\s+/g, " ").trim();
  if (!text) return null;

  const cepMatch = CEP.exec(text);
  const cep = cepMatch ? `${cepMatch[1]}${cepMatch[2]}${cepMatch[3]}` : null;
  if (cepMatch) text = text.replace(cepMatch[0], " ");
  text = text
    .replace(/\bCEP\b\s*:?/gi, " ")
    .replace(/\bs\s*\/\s*n[ºo°]?(?![\p{L}\d])/giu, " ")
    .replace(/\b(?:n[ºo°]\.?|n\.|n[uú]mero|num\.)\s*(?=\d)/gi, "")
    .replace(/\bkm\s*\d+(?:[.,]\d+)?/gi, " ")
    .replace(INLINE_COMPLEMENT, " ");

  const segments = text
    .split(SEGMENT_SEPARATOR)
    .flatMap(splitTrailingState)
    .map(tidy)
    .filter((segment) => segment && !/^bra[sz]il$/i.test(segment));
  const first = segments.shift() ?? "";
  if (!first && !cep) return null;

  // O número depois da vírgula é o da porta: um número no fim do primeiro
  // trecho é então parte do nome ("Rua Projetada 7, 100", "Rua 25 de Março, 100").
  const numberAfterComma = /^\d{1,6}[A-Za-z]?$/.test(segments[0] ?? "");
  const split = numberAfterComma
    ? { street: first, number: segments.shift() ?? null, rest: "" }
    : splitStreetNumber(first);
  const number = split.number;
  if (split.rest) segments.unshift(...splitTrailingState(tidy(split.rest)).map(tidy));

  const places = segments.filter((segment) => !COMPLEMENT_SEGMENT.test(segment));
  // A UF é a última sigla; o que vem depois dela não é endereço.
  const stateIndex = places.map((segment) => STATES.has(segment.toUpperCase())).lastIndexOf(true);
  const state = stateIndex === -1 ? null : places[stateIndex].toUpperCase();
  const before = (stateIndex === -1 ? places : places.slice(0, stateIndex)).map(expandNames);
  const city = state && before.length > 0 ? (before.pop() ?? null) : null;

  const street = expandStreet(tidy(split.street));
  if (!street && !cep) return null;
  return {
    text: [street, number, ...before, city, state].filter(Boolean).join(", "),
    street,
    number,
    localities: before,
    city,
    state,
    cep,
  };
}
