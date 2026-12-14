import { Loader2, MapPinPlus, Search } from "lucide-react";

import { Button } from "@/components/ui/button";
import { missingPositionReason, type ObraPin, type PlacedObra } from "@/lib/mapa/obra-pins";
import { cn } from "@/lib/utils";

import { ObraPlate, obraStatusLabel } from "./obra-status";
import { PanelSection } from "./panel-section";

/** Obras que estão no mapa: clicar leva o mapa até o pin. */
export function PlacedObrasSection({
  obras,
  filtered,
  crewCountByObra,
  onFocus,
}: {
  obras: PlacedObra[];
  /** Há busca ou filtro de status ativo (muda o texto de lista vazia). */
  filtered: boolean;
  /** Pessoas em serviço por obra; `null` para quem não vê o ponto. */
  crewCountByObra: Map<string, number> | null;
  onFocus: (obra: PlacedObra) => void;
}) {
  return (
    <PanelSection title="Obras no mapa" count={obras.length}>
      {obras.length === 0 ? (
        <p className="px-3 pb-3 text-sm text-muted-foreground">
          {filtered ? "Nenhuma obra no mapa com esse filtro." : "Nenhuma obra tem posição ainda."}
        </p>
      ) : (
        <ul className="pb-1">
          {obras.map((obra) => {
            const crewCount = crewCountByObra?.get(obra.projectId) ?? 0;
            return (
              <li key={obra.projectId}>
                <button
                  type="button"
                  onClick={() => onFocus(obra)}
                  className="flex w-full items-start gap-2.5 px-3 py-2 text-left transition-colors hover:bg-muted focus-visible:bg-muted focus-visible:outline-none"
                >
                  <span className="pt-0.5">
                    <ObraPlate obra={obra} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{obra.name}</span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {[obraStatusLabel(obra.status), obra.customerName].filter(Boolean).join(" · ")}
                    </span>
                  </span>
                  {crewCount > 0 ? (
                    <span
                      className="mt-0.5 inline-flex shrink-0 items-center gap-1 text-xs font-medium tabular-nums text-muted-foreground"
                      title={`${crewCount} em serviço nesta obra agora`}
                    >
                      <span className="size-2 rounded-full bg-[#16a34a]" />
                      {crewCount}
                    </span>
                  ) : null}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </PanelSection>
  );
}

/** Obras ativas que ainda não têm posição, com o motivo e como resolver. */
export function UnplacedObrasSection({
  obras,
  prominent,
  locatableCount,
  canEdit,
  placingId,
  locating,
  onStartPlacing,
  onLocateByAddress,
}: {
  obras: ObraPin[];
  /** Nenhuma obra está no mapa ainda: a seção vira o assunto principal. */
  prominent: boolean;
  /** Obras sem posição que têm endereço, sem contar busca e filtro. */
  locatableCount: number;
  canEdit: boolean;
  /** Obra que está sendo marcada no mapa agora. */
  placingId: string | null;
  locating: boolean;
  onStartPlacing: (obra: ObraPin) => void;
  onLocateByAddress: () => void;
}) {
  return (
    <PanelSection title="Sem posição no mapa" count={obras.length} highlighted={prominent}>
      <div className="space-y-2 px-3 pb-2">
        {prominent ? (
          <p className="text-sm">
            {canEdit
              ? "Nenhuma obra está no mapa ainda. Busque todas pelo endereço de uma vez ou marque cada uma à mão."
              : "Nenhuma obra está no mapa ainda. Quem edita obras pode localizá-las pelo endereço ou marcá-las à mão."}
          </p>
        ) : null}
        {canEdit && locatableCount > 0 ? (
          <div className="space-y-1">
            <Button
              variant={prominent ? "default" : "outline"}
              size="sm"
              className="w-full"
              onClick={onLocateByAddress}
              disabled={locating}
            >
              {locating ? <Loader2 className="animate-spin" /> : <Search />}
              Localizar pelo endereço
            </Button>
            <p className="text-xs text-muted-foreground">
              Busca {locatableCount === 1 ? "a obra que tem" : `as ${locatableCount} obras que têm`} endereço.
              As posições aparecem aos poucos, uma a cada poucos segundos.
            </p>
          </div>
        ) : null}
      </div>
      <ul className="pb-1">
        {obras.map((obra) => {
          const placing = placingId === obra.projectId;
          return (
            <li
              key={obra.projectId}
              className={cn("flex items-start gap-2.5 px-3 py-2", placing && "bg-primary/5")}
            >
              <span className="pt-0.5">
                <ObraPlate obra={obra} outlined />
              </span>
              <div className="min-w-0 flex-1 space-y-0.5">
                <div className="truncate text-sm font-medium">{obra.name}</div>
                <div className="flex items-center gap-1 text-xs text-muted-foreground">
                  {obra.lookupStatus === "pending" ? (
                    <Loader2 className="size-3 shrink-0 animate-spin motion-reduce:animate-none" />
                  ) : null}
                  {missingPositionReason(obra.lookupStatus)}
                </div>
                {obra.address ? (
                  <div className="truncate text-xs text-muted-foreground" title={obra.address}>
                    {obra.address}
                  </div>
                ) : null}
                {canEdit ? (
                  <Button
                    variant="outline"
                    size="xs"
                    className="mt-1"
                    onClick={() => onStartPlacing(obra)}
                    disabled={placing}
                  >
                    <MapPinPlus />
                    {placing ? "Clique no mapa…" : "Marcar no mapa"}
                  </Button>
                ) : null}
              </div>
            </li>
          );
        })}
      </ul>
    </PanelSection>
  );
}
