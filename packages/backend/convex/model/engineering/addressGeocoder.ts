import { type ParsedAddress, parseAddress } from "./addressParsing";

// Endereço em texto → coordenadas. O texto é o que a pessoa digitou na obra
// ("Alameda Lorena 2018, Jardins"): o parser separa rua, número, bairro,
// cidade e CEP, e a busca tenta as formas que o Nominatim (OpenStreetMap)
// costuma achar, da mais completa à mais simples. O CEP, quando existe, vai à
// BrasilAPI para descobrir cidade e rua.
//
// O Nominatim público pede no máximo uma busca por segundo e um User-Agent que
// identifique o app; as buscas de uma obra saem espaçadas aqui, e as de obras
// diferentes em projectLocation.ts.

/**
 * Versão da estratégia de busca. Aumente quando a busca passar a achar
 * endereços que antes não achava: os "não encontrado" gravados por uma versão
 * anterior voltam sozinhos para a fila.
 */
export const ADDRESS_GEOCODER_VERSION = 2;

export type AddressLookupResult =
  | {
      status: "found";
      latitude: number;
      longitude: number;
      /** O pin ficou na rua (ou no bairro), não no número. */
      approximate: boolean;
    }
  | { status: "not_found" }
  | { status: "failed" };

const SEARCH_URL = "https://nominatim.openstreetmap.org/search";
const CEP_URL = "https://brasilapi.com.br/api/cep/v1";
const USER_AGENT = "rlpapp/1.0 (+https://app.rlpeng.com.br)";
const REQUEST_TIMEOUT_MS = 8_000;
/** Intervalo entre duas buscas seguidas, com folga sobre o limite de 1/s. */
export const GEOCODER_SPACING_MS = 1_200;
/** Buscas por endereço, no máximo: o pior caso cabe no prazo do trabalhador da fila. */
export const MAX_SEARCHES_PER_ADDRESS = 4;

/**
 * Região onde a RLP atua (Grande São Paulo e Baixada Santista), como
 * "oeste,norte,leste,sul". Endereço que não diz a cidade é procurado aqui.
 */
const HOME_VIEWBOX = "-47.25,-23.15,-46.15,-24.05";

/** `place_rank` do Nominatim: 26 é rua; acima disso, número, prédio ou ponto. */
const STREET_RANK = 26;
/**
 * Um resultado "no número" que cai a mais que isto da rua achada com o bairro
 * é outra rua de mesmo nome, não a da obra.
 */
const SAME_STREET_MAX_KM = 5;

export type AddressSearch = {
  query: string;
  /** `home`: só dentro da região da RLP; `prefer_home`: ela primeiro, o resto depois. */
  area: "anywhere" | "prefer_home" | "home";
};

function joinParts(parts: Array<string | null>): string {
  return parts.filter(Boolean).join(", ");
}

/**
 * As buscas a tentar para um endereço, em ordem. `cep` é o que a consulta do
 * CEP devolveu (cidade, UF e rua), quando o endereço tem CEP.
 */
export function addressSearches(
  address: ParsedAddress,
  cep: CepInfo | null = null
): AddressSearch[] {
  const city = address.city ?? cep?.city ?? null;
  const state = address.state ?? cep?.state ?? null;
  const streetLine = joinParts([address.street, address.number]);
  const searches: AddressSearch[] = [];
  const add = (query: string, area: AddressSearch["area"]) => {
    if (query && !searches.some((search) => search.query === query && search.area === area)) {
      searches.push({ query, area });
    }
  };

  if (city && state) {
    // Com cidade e UF, o bairro mais atrapalha do que ajuda: o nome usado no
    // dia a dia ("Jardins") raramente é o do mapa.
    add(joinParts([streetLine, city, state]), "anywhere");
    add(joinParts([streetLine, ...address.localities, city, state]), "anywhere");
    if (cep?.street && cep.street !== address.street) {
      add(joinParts([cep.street, address.number, city, state]), "anywhere");
    }
  } else if (address.localities.length > 0) {
    // Sem UF não dá para saber se "Jardins" é bairro ou cidade: primeiro o
    // texto todo, depois só rua e número dentro da região da RLP.
    add(joinParts([streetLine, ...address.localities, state]), "prefer_home");
    add(joinParts([streetLine, state]), "home");
  } else {
    add(joinParts([streetLine, state]), "home");
    add(joinParts([streetLine, state]), "prefer_home");
  }
  add(address.text, city && state ? "anywhere" : "prefer_home");
  return searches.slice(0, MAX_SEARCHES_PER_ADDRESS);
}

type Place = { latitude: number; longitude: number; rank: number };

type SearchOutcome =
  | { status: "found"; place: Place }
  | { status: "not_found" }
  | { status: "failed" };

/** O JSON da resposta, ou o status HTTP quando o serviço responde com erro. */
async function fetchJson(url: URL): Promise<{ body: unknown } | { error: number }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      headers: { "User-Agent": USER_AGENT, "Accept-Language": "pt-BR" },
      signal: controller.signal,
    });
    if (!response.ok) return { error: response.status };
    return { body: await response.json() };
  } finally {
    clearTimeout(timer);
  }
}

async function search({ query, area }: AddressSearch): Promise<SearchOutcome> {
  const url = new URL(SEARCH_URL);
  url.searchParams.set("q", query);
  url.searchParams.set("format", "jsonv2");
  url.searchParams.set("limit", "1");
  url.searchParams.set("countrycodes", "br");
  if (area !== "anywhere") url.searchParams.set("viewbox", HOME_VIEWBOX);
  if (area === "home") url.searchParams.set("bounded", "1");

  try {
    const response = await fetchJson(url);
    const body = "body" in response ? response.body : null;
    if (!Array.isArray(body)) return { status: "failed" };
    const first = body[0] as { lat?: unknown; lon?: unknown; place_rank?: unknown } | undefined;
    if (!first) return { status: "not_found" };
    const latitude = Number(first.lat);
    const longitude = Number(first.lon);
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return { status: "failed" };
    // Sem `place_rank` (não deveria acontecer), o resultado conta como exato.
    const rank = Number(first.place_rank ?? 30);
    return { status: "found", place: { latitude, longitude, rank } };
  } catch {
    return { status: "failed" };
  }
}

type CepInfo = { street: string | null; city: string; state: string };

/**
 * Cidade, UF e rua de um CEP. `unknown`: o CEP não existe; `failed`: o serviço
 * não respondeu (não dá para dizer que o endereço não existe).
 */
async function lookupCep(cep: string): Promise<CepInfo | "unknown" | "failed"> {
  try {
    const response = await fetchJson(new URL(`${CEP_URL}/${cep}`));
    if ("error" in response) {
      return response.error === 404 || response.error === 400 ? "unknown" : "failed";
    }
    const body = (response.body ?? {}) as { street?: unknown; city?: unknown; state?: unknown };
    if (typeof body.city !== "string" || typeof body.state !== "string") return "unknown";
    if (!body.city || !body.state) return "unknown";
    return {
      street: typeof body.street === "string" && body.street ? body.street : null,
      city: body.city,
      state: body.state,
    };
  } catch {
    return "failed";
  }
}

function distanceKm(a: Place, b: Place): number {
  const toRad = (degrees: number) => (degrees * Math.PI) / 180;
  const dLat = toRad(b.latitude - a.latitude);
  const dLon = toRad(b.longitude - a.longitude);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.latitude)) * Math.cos(toRad(b.latitude)) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

function found(place: Place): AddressLookupResult {
  return {
    status: "found",
    latitude: place.latitude,
    longitude: place.longitude,
    approximate: place.rank <= STREET_RANK,
  };
}

/**
 * Busca o endereço. Para endereço com número, segue tentando até achar o
 * número; se só a rua aparecer, fica com ela e marca a posição como
 * aproximada. Uma falha do serviço não é confundida com "não achou".
 */
export async function geocodeAddress(text: string): Promise<AddressLookupResult> {
  const parsed = parseAddress(text);
  if (!parsed) return { status: "not_found" };
  const cepAnswer = parsed.cep ? await lookupCep(parsed.cep) : "unknown";
  const cep = typeof cepAnswer === "object" ? cepAnswer : null;
  /** Sem a resposta do CEP, "não achei" pode ser só falta da cidade: tenta de novo depois. */
  const notFound: AddressLookupResult = { status: cepAnswer === "failed" ? "failed" : "not_found" };
  // Endereço que é só o CEP: a rua vem da consulta dele.
  const address = parsed.street
    ? parsed
    : cep?.street
      ? { ...parsed, street: cep.street, text: `${cep.street}, ${cep.city}, ${cep.state}` }
      : null;
  if (!address) return notFound;
  const wantsNumber = address.number !== null;

  /** A rua achada enquanto o número não aparece. */
  let street: Place | null = null;
  for (const [index, attempt] of addressSearches(address, cep).entries()) {
    if (index > 0) {
      await new Promise((resolve) => setTimeout(resolve, GEOCODER_SPACING_MS));
    }
    const outcome = await search(attempt);
    if (outcome.status === "failed") return outcome;
    if (outcome.status === "not_found") continue;
    const { place } = outcome;
    if (place.rank < STREET_RANK) {
      // Bairro ou cidade: só serve se o endereço for só isso mesmo.
      if (!wantsNumber && address.localities.length === 0) return found(place);
      continue;
    }
    if (place.rank === STREET_RANK) {
      if (!wantsNumber) return found(place);
      street ??= place;
      continue;
    }
    if (street && distanceKm(street, place) > SAME_STREET_MAX_KM) continue;
    return found(place);
  }
  return street ? found(street) : notFound;
}
