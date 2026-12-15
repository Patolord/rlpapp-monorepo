import type { api } from "@rlpapp/backend/convex/_generated/api";
import type { FunctionReturnType } from "convex/server";

/** Uma obra ativa como o mapa a recebe (`projects.listMapPins`). */
export type ObraPin = FunctionReturnType<typeof api.projects.listMapPins>[number];

/** Obra que já tem posição: entra no mapa. */
export type PlacedObra = ObraPin & { latitude: number; longitude: number };

export type ObraStatus = NonNullable<ObraPin["status"]>;

/** Filtro de status: um status, "none" (obra sem status) ou "all". */
export type ObraStatusFilter = ObraStatus | "none" | "all";

/** Cor do pin por status da obra (diferentes das cores de status do ponto). */
export const OBRA_STATUS_COLOR: Record<ObraStatus | "none", string> = {
  planning: "#0e7490",
  in_progress: "#1d4ed8",
  paused: "#c2410c",
  completed: "#475569",
  archived: "#94a3b8",
  none: "#64748b",
};

export function obraStatusColor(status: ObraPin["status"]): string {
  return OBRA_STATUS_COLOR[status ?? "none"];
}

/** De onde veio a posição do pin, como o popup explica. */
export const POSITION_SOURCE_LABEL: Record<NonNullable<ObraPin["positionSource"]>, string> = {
  geocoded: "Posição pelo endereço",
  geofence: "Centro da cerca do ponto",
  manual: "Marcada à mão",
};

/** A busca do endereço está para rodar ou rodando: é só esperar. */
export function isLookingUp(lookupStatus: ObraPin["lookupStatus"]): boolean {
  return lookupStatus === "not_requested" || lookupStatus === "pending";
}

/** Por que a obra ainda não está no mapa e, quando há o que fazer, o que fazer. */
export function missingPositionReason(lookupStatus: ObraPin["lookupStatus"]): string {
  switch (lookupStatus) {
    case "not_requested":
    case "pending":
      return "Buscando o endereço…";
    case "not_found":
      return "Endereço não encontrado. Confira rua, número e cidade.";
    case "failed":
      return "Busca indisponível agora. Nova tentativa automática em alguns minutos.";
    default:
      return "Sem endereço cadastrado";
  }
}

/** Nome da ação de digitar o endereço: corrigir o que existe ou informar o que falta. */
export function addressActionLabel(obra: Pick<ObraPin, "address">): string {
  return obra.address ? "Corrigir endereço" : "Informar endereço";
}

/** O endereço como é gravado: sem espaços sobrando; vazio vira `null` (obra sem endereço). */
export function normalizeAddress(text: string): string | null {
  const address = text.trim().replace(/\s+/g, " ");
  return address === "" ? null : address;
}

/**
 * O que dizer depois de gravar o endereço. O pin só acompanha o endereço
 * quando não foi marcado à mão nem vem da cerca do ponto.
 */
export function addressSavedMessage(
  obra: Pick<ObraPin, "positionSource">,
  address: string | null
): string {
  if (address === null) return "Endereço removido.";
  if (obra.positionSource === "manual" || obra.positionSource === "geofence") {
    return "Endereço salvo.";
  }
  return "Endereço salvo. O pin aparece em instantes.";
}

/** Identifica a busca de uma obra; muda quando o endereço muda. */
function lookupKey(pin: ObraPin): string {
  return `${pin.projectId}|${pin.address ?? ""}`;
}

/**
 * Buscas de endereço que a tela ainda precisa pedir ao servidor
 * (`projects.locateByAddress`): as que não entraram na fila e, só ao abrir a
 * tela (`opening`), também as que falharam, que depois o servidor refaz
 * sozinho. `requested` são as já pedidas, para não pedir de novo a cada
 * atualização dos dados.
 */
export function lookupsToRequest(
  pins: readonly ObraPin[],
  requested: ReadonlySet<string>,
  opening: boolean
): string[] {
  return pins
    .filter(
      (pin) =>
        pin.lookupStatus === "not_requested" || (opening && pin.lookupStatus === "failed")
    )
    .map(lookupKey)
    .filter((key) => !requested.has(key));
}

export function isPlaced(pin: ObraPin): pin is PlacedObra {
  return pin.latitude !== null && pin.longitude !== null;
}

function byName(a: ObraPin, b: ObraPin): number {
  return a.name.localeCompare(b.name, "pt-BR", { numeric: true, sensitivity: "base" });
}

/** Separa as obras que entram no mapa das que ainda não têm posição, em ordem alfabética. */
export function splitByPosition(pins: readonly ObraPin[]): {
  placed: PlacedObra[];
  unplaced: ObraPin[];
} {
  const placed: PlacedObra[] = [];
  const unplaced: ObraPin[] = [];
  for (const pin of pins) {
    if (isPlaced(pin)) placed.push(pin);
    else unplaced.push(pin);
  }
  return { placed: placed.sort(byName), unplaced: unplaced.sort(byName) };
}

/** Texto sem acentos e em minúsculas, para a busca. */
export function searchKey(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .trim();
}

/**
 * Obras que passam pela busca (nome, número, cliente ou endereço; cada palavra
 * precisa aparecer em algum deles) e pelo filtro de status.
 */
export function filterObras(
  pins: readonly ObraPin[],
  filter: { search: string; status: ObraStatusFilter }
): ObraPin[] {
  const terms = searchKey(filter.search).split(/\s+/).filter(Boolean);
  return pins.filter((pin) => {
    if (filter.status !== "all" && (pin.status ?? "none") !== filter.status) return false;
    if (terms.length === 0) return true;
    const haystack = searchKey(
      [pin.name, pin.legacyNumber ?? "", pin.customerName ?? "", pin.address ?? ""].join(" ")
    );
    return terms.every((term) => haystack.includes(term));
  });
}

/** Status presentes entre as obras, na ordem do ciclo de vida ("none" por último). */
export function statusesInUse(pins: readonly ObraPin[]): Array<ObraStatus | "none"> {
  const order: Array<ObraStatus | "none"> = [
    "planning",
    "in_progress",
    "paused",
    "completed",
    "archived",
    "none",
  ];
  const present = new Set(pins.map((pin) => pin.status ?? "none"));
  return order.filter((status) => present.has(status));
}
