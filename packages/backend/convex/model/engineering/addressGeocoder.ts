// Endereço em texto → coordenadas, pelo Nominatim (OpenStreetMap). O serviço
// público pede no máximo uma busca por segundo e um User-Agent que identifique
// o app; quem chama espaça as buscas (ver projectLocation.ts).

export type AddressLookupResult =
  | { status: "found"; latitude: number; longitude: number }
  | { status: "not_found" }
  | { status: "failed" };

const SEARCH_URL = "https://nominatim.openstreetmap.org/search";
const USER_AGENT = "rlpapp/1.0 (+https://app.rlpeng.com.br)";
const REQUEST_TIMEOUT_MS = 10_000;
/** Intervalo entre duas buscas seguidas, com folga sobre o limite de 1/s. */
export const GEOCODER_SPACING_MS = 1_200;

const CEP = /\b\d{5}-?\d{3}\b/g;

/**
 * As formas de buscar um endereço, da mais completa à mais simples. O CEP
 * costuma atrapalhar quando a rua não está mapeada com ele.
 */
export function addressSearchQueries(address: string): string[] {
  const full = address.replace(/\s+/g, " ").trim();
  if (!full) return [];
  const withoutCep = full
    .replace(CEP, "")
    .replace(/\bCEP:?/gi, "")
    .replace(/\s*[,;-]\s*(?=[,;-]|$)/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return withoutCep && withoutCep !== full ? [full, withoutCep] : [full];
}

async function search(query: string): Promise<AddressLookupResult> {
  const url = new URL(SEARCH_URL);
  url.searchParams.set("q", query);
  url.searchParams.set("format", "jsonv2");
  url.searchParams.set("limit", "1");
  url.searchParams.set("countrycodes", "br");

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      headers: { "User-Agent": USER_AGENT, "Accept-Language": "pt-BR" },
      signal: controller.signal,
    });
    if (!response.ok) return { status: "failed" };
    const body: unknown = await response.json();
    const first = Array.isArray(body) ? (body[0] as { lat?: unknown; lon?: unknown }) : undefined;
    if (!first) return { status: "not_found" };
    const latitude = Number(first.lat);
    const longitude = Number(first.lon);
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
      return { status: "failed" };
    }
    return { status: "found", latitude, longitude };
  } catch {
    return { status: "failed" };
  } finally {
    clearTimeout(timer);
  }
}

/** Busca o endereço; uma falha do serviço não é confundida com "não achou". */
export async function geocodeAddress(address: string): Promise<AddressLookupResult> {
  const queries = addressSearchQueries(address);
  let result: AddressLookupResult = { status: "not_found" };
  for (const [index, query] of queries.entries()) {
    if (index > 0) {
      await new Promise((resolve) => setTimeout(resolve, GEOCODER_SPACING_MS));
    }
    result = await search(query);
    if (result.status !== "not_found") return result;
  }
  return result;
}
