import { ChevronDown, Eye, EyeOff, Search, X } from "lucide-react";
import { useEffect, useRef, type ReactNode, type Ref } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { CrewMember, LocatedCrewMember } from "@/lib/mapa/crew";
import type { ObraPin, ObraStatusFilter, PlacedObra } from "@/lib/mapa/obra-pins";
import { VISIT_COLOR, type VisitPin } from "@/lib/mapa/visits";
import { cn } from "@/lib/utils";

import { CrewSection } from "./crew-section";
import {
  PlacedObrasSection,
  UNPLACED_SECTION_ID,
  UnplacedObrasSection,
} from "./obra-sections";
import { obraStatusLabel } from "./obra-status";
import { VisitSection } from "./visit-section";

export type MapLayers = { obras: boolean; crew: boolean; visits: boolean };

const LIST_ID = "mapa-lista";

function LayerToggle({
  label,
  count,
  pressed,
  swatch,
  onToggle,
}: {
  label: string;
  count: number | null;
  pressed: boolean;
  swatch: ReactNode;
  onToggle: () => void;
}) {
  const Icon = pressed ? Eye : EyeOff;
  return (
    <button
      type="button"
      aria-pressed={pressed}
      title={pressed ? `Ocultar ${label.toLowerCase()} no mapa` : `Mostrar ${label.toLowerCase()} no mapa`}
      onClick={onToggle}
      className={cn(
        "flex h-8 items-center gap-1.5 rounded-md border px-2 text-[13px] font-medium transition-colors outline-none focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring/45",
        pressed
          ? "border-control-border bg-card text-foreground shadow-xs"
          : "border-transparent bg-muted text-muted-foreground"
      )}
    >
      <span className={cn("inline-flex", !pressed && "opacity-40")}>{swatch}</span>
      <span>{label}</span>
      {count === null ? null : <span className="text-xs tabular-nums text-muted-foreground">{count}</span>}
      <Icon className="size-3.5 text-muted-foreground" />
    </button>
  );
}

/**
 * Cartão que flutua sobre o mapa: a busca e o filtro de status das obras, as
 * camadas (obras, equipe e OS) e, recolhível, a lista: obras no mapa, obras sem
 * posição e, para quem vê o ponto, a equipe em serviço.
 */
export function MapaPanel({
  toolbarRef,
  loading,
  open,
  onOpenChange,
  layers,
  onToggleLayer,
  search,
  onSearchChange,
  status,
  statusOptions,
  onStatusChange,
  placed,
  unplaced,
  totalPlaced,
  unplacedOpen,
  onUnplacedOpenChange,
  revealUnplaced,
  crew,
  visits,
  now,
  showsLive,
  crewCountByObra,
  canEdit,
  placingId,
  onFocusObra,
  onFocusPerson,
  onFocusVisit,
  onEditAddress,
  onStartPlacing,
}: {
  /** A barra de busca e camadas, a parte do cartão que fica sempre à mostra. */
  toolbarRef?: Ref<HTMLDivElement>;
  /** As obras ainda não chegaram. */
  loading: boolean;
  /** A lista está aberta (a busca, o filtro e as camadas ficam sempre à mostra). */
  open: boolean;
  onOpenChange: (open: boolean) => void;
  layers: MapLayers;
  onToggleLayer: (layer: keyof MapLayers) => void;
  search: string;
  onSearchChange: (search: string) => void;
  status: ObraStatusFilter;
  statusOptions: Array<Exclude<ObraStatusFilter, "all">>;
  onStatusChange: (status: ObraStatusFilter) => void;
  /** Obras no mapa e sem posição, já com busca e filtro aplicados. */
  placed: PlacedObra[];
  unplaced: ObraPin[];
  /** Obras no mapa sem contar busca e filtro. */
  totalPlaced: number;
  unplacedOpen: boolean;
  onUnplacedOpenChange: (open: boolean) => void;
  /** Mudar este valor rola a lista até as obras sem posição. */
  revealUnplaced: number;
  /** Em serviço agora; `null` para quem não vê o ponto, `undefined` carregando. */
  crew: CrewMember[] | null | undefined;
  /** Check-ins de OS de hoje; `null` para quem não vê ordens de serviço, `undefined` carregando. */
  visits: VisitPin[] | null | undefined;
  /** O "agora" que envelhece as posições em tempo real. */
  now: number;
  /** Quem olha vê a localização em serviço da equipe. */
  showsLive: boolean;
  crewCountByObra: Map<string, number> | null;
  canEdit: boolean;
  placingId: string | null;
  onFocusObra: (obra: PlacedObra) => void;
  onFocusPerson: (person: LocatedCrewMember) => void;
  onFocusVisit: (visit: VisitPin) => void;
  onEditAddress: (obra: ObraPin) => void;
  onStartPlacing: (obra: ObraPin) => void;
}) {
  const filtered = search.trim() !== "" || status !== "all";

  const listRef = useRef<HTMLDivElement>(null);
  const revealed = useRef(revealUnplaced);
  useEffect(() => {
    if (revealed.current === revealUnplaced) return;
    revealed.current = revealUnplaced;
    const list = listRef.current;
    const section = document.getElementById(UNPLACED_SECTION_ID);
    // Rola só a lista (ela é o `offsetParent` da seção), nunca o mapa em volta.
    if (list && section) list.scrollTo({ top: section.offsetTop });
  }, [revealUnplaced]);

  return (
    <div className="pointer-events-auto flex max-h-full flex-col overflow-hidden rounded-xl border border-border bg-card shadow-lg">
      <div ref={toolbarRef} className="space-y-2 p-2.5">
        <div className="flex gap-2">
          <div className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={search}
              onChange={(event) => onSearchChange(event.target.value)}
              placeholder="Buscar obra"
              aria-label="Buscar obra, cliente ou endereço"
              title="Busca por nome, número, cliente ou endereço da obra"
              className="h-9 pr-8 pl-8"
            />
            {search ? (
              <button
                type="button"
                aria-label="Limpar busca"
                onClick={() => onSearchChange("")}
                className="absolute top-1/2 right-2 -translate-y-1/2 rounded-sm text-muted-foreground hover:text-foreground"
              >
                <X className="size-4" />
              </button>
            ) : null}
          </div>
          <Select value={status} onValueChange={(value) => onStatusChange(value as ObraStatusFilter)}>
            <SelectTrigger
              aria-label="Status da obra"
              className={cn(
                "h-9 w-auto max-w-[9.5rem] shrink-0 px-2.5",
                status !== "all" && "border-primary/40 bg-primary/5"
              )}
            >
              <SelectValue>
                {(value: ObraStatusFilter) => (value === "all" ? "Status" : obraStatusLabel(value))}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Todos os status</SelectItem>
              {statusOptions.map((option) => (
                <SelectItem key={option} value={option}>
                  {obraStatusLabel(option)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <LayerToggle
            label="Obras"
            count={loading ? null : totalPlaced}
            pressed={layers.obras}
            swatch={<span className="size-2.5 rounded-[3px] bg-[#1d4ed8]" />}
            onToggle={() => onToggleLayer("obras")}
          />
          {crew !== null ? (
            <LayerToggle
              label="Equipe"
              count={crew?.length ?? null}
              pressed={layers.crew}
              swatch={<span className="size-2.5 rounded-full bg-[#16a34a]" />}
              onToggle={() => onToggleLayer("crew")}
            />
          ) : null}
          {visits !== null ? (
            <LayerToggle
              label="OS"
              count={visits?.length ?? null}
              pressed={layers.visits}
              swatch={
                <span className="size-2.5 rounded-full" style={{ backgroundColor: VISIT_COLOR }} />
              }
              onToggle={() => onToggleLayer("visits")}
            />
          ) : null}
          <Button
            variant="ghost"
            size="sm"
            className="ml-auto px-2"
            aria-expanded={open}
            aria-controls={LIST_ID}
            title={open ? "Ocultar a lista" : "Mostrar a lista"}
            onClick={() => onOpenChange(!open)}
          >
            Lista
            <ChevronDown
              className={cn(
                "transition-transform duration-200 motion-reduce:transition-none",
                open && "rotate-180"
              )}
            />
          </Button>
        </div>
      </div>

      <div
        id={LIST_ID}
        ref={listRef}
        hidden={!open}
        className="relative min-h-0 flex-1 overflow-y-auto border-t border-border"
      >
        {loading ? (
          <p className="p-3 text-sm text-muted-foreground">Carregando as obras…</p>
        ) : placed.length + unplaced.length === 0 ? (
          <div className="space-y-2 border-b border-border p-3">
            <p className="text-sm text-muted-foreground">
              {filtered ? "Nenhuma obra com essa busca." : "Nenhuma obra ativa."}
            </p>
            {filtered ? (
              <Button
                variant="outline"
                size="xs"
                onClick={() => {
                  onSearchChange("");
                  onStatusChange("all");
                }}
              >
                Limpar busca e filtro
              </Button>
            ) : null}
          </div>
        ) : (
          <>
            <PlacedObrasSection
              obras={placed}
              filtered={filtered}
              crewCountByObra={crewCountByObra}
              onFocus={onFocusObra}
            />
            {unplaced.length > 0 ? (
              <UnplacedObrasSection
                obras={unplaced}
                open={unplacedOpen}
                onOpenChange={onUnplacedOpenChange}
                canEdit={canEdit}
                placingId={placingId}
                onEditAddress={onEditAddress}
                onStartPlacing={onStartPlacing}
              />
            ) : null}
          </>
        )}
        {visits !== null ? <VisitSection visits={visits} onFocus={onFocusVisit} /> : null}
        {crew !== null ? <CrewSection crew={crew} now={now} showsLive={showsLive} onFocus={onFocusPerson} /> : null}
      </div>
    </div>
  );
}
