import { Loader2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  addressActionLabel,
  isLookingUp,
  missingPositionReason,
  type ObraPin,
  type PlacedObra,
} from "@/lib/mapa/obra-pins";
import { cn } from "@/lib/utils";

import { ObraPlate, obraStatusLabel } from "./obra-status";
import { PanelSection } from "./panel-section";
import { QuietAction } from "./quiet-action";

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
                    {obra.positionApproximate ? (
                      <span className="block text-xs text-amber-700">Posição aproximada</span>
                    ) : null}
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

/** Id da seção, para a tela rolar a lista até ela. */
export const UNPLACED_SECTION_ID = "mapa-sem-posicao";

/**
 * Obras ativas que ainda não têm posição, cada uma com o motivo. A posição vem
 * sozinha do endereço; quem edita obras corrige o endereço digitando e, só se
 * precisar, marca o ponto no mapa.
 */
export function UnplacedObrasSection({
  obras,
  open,
  onOpenChange,
  canEdit,
  placingId,
  onEditAddress,
  onStartPlacing,
}: {
  obras: ObraPin[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  canEdit: boolean;
  /** Obra que está sendo marcada no mapa agora. */
  placingId: string | null;
  onEditAddress: (obra: ObraPin) => void;
  onStartPlacing: (obra: ObraPin) => void;
}) {
  return (
    <PanelSection
      id={UNPLACED_SECTION_ID}
      title="Sem posição"
      count={obras.length}
      quiet
      open={open}
      onOpenChange={onOpenChange}
    >
      <ul className="pb-1">
        {obras.map((obra) => {
          const lookingUp = isLookingUp(obra.lookupStatus);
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
                {obra.address ? (
                  <div className="truncate text-xs text-muted-foreground" title={obra.address}>
                    {obra.address}
                  </div>
                ) : null}
                <div
                  className={cn(
                    "flex items-start gap-1.5 text-xs",
                    obra.lookupStatus === "not_found" ? "text-amber-800" : "text-muted-foreground"
                  )}
                >
                  {lookingUp ? (
                    <Loader2 className="mt-px size-3 shrink-0 animate-spin motion-reduce:animate-none" />
                  ) : null}
                  <span>{missingPositionReason(obra.lookupStatus)}</span>
                </div>
                {/* Com a busca rodando não há o que corrigir: é só esperar. */}
                {canEdit && !lookingUp ? (
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-1">
                    <Button variant="outline" size="xs" onClick={() => onEditAddress(obra)}>
                      {addressActionLabel(obra)}
                    </Button>
                    <QuietAction disabled={placing} onClick={() => onStartPlacing(obra)}>
                      {placing ? "Clique no mapa…" : "Marcar no mapa"}
                    </QuietAction>
                  </div>
                ) : null}
              </div>
            </li>
          );
        })}
      </ul>
    </PanelSection>
  );
}
