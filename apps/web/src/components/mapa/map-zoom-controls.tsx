import { Minus, Plus, Scan } from "lucide-react";

import { Button } from "@/components/ui/button";

/**
 * Botões do mapa: enquadrar tudo e zoom. Ficam por cima do mapa, no lugar dos
 * botões do Leaflet, para não disputar o canto com a lista e a legenda.
 */
export function MapZoomControls({
  canFit,
  onFit,
  onZoomIn,
  onZoomOut,
}: {
  /** Há o que enquadrar (alguma obra ou pessoa desenhada). */
  canFit: boolean;
  onFit: () => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
}) {
  return (
    <div className="pointer-events-auto flex shrink-0 flex-col gap-2">
      {canFit ? (
        <Button
          variant="outline"
          size="icon-sm"
          className="shadow-md"
          aria-label="Ver tudo no mapa"
          title="Ver tudo no mapa"
          onClick={onFit}
        >
          <Scan />
        </Button>
      ) : null}
      <div className="flex flex-col rounded-sm shadow-md">
        <Button
          variant="outline"
          size="icon-sm"
          className="rounded-b-none shadow-none"
          aria-label="Aproximar"
          title="Aproximar"
          onClick={onZoomIn}
        >
          <Plus />
        </Button>
        <Button
          variant="outline"
          size="icon-sm"
          className="-mt-px rounded-t-none shadow-none"
          aria-label="Afastar"
          title="Afastar"
          onClick={onZoomOut}
        >
          <Minus />
        </Button>
      </div>
    </div>
  );
}
