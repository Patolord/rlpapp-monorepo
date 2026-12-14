import { Eye, EyeOff, Search, X } from "lucide-react";
import type { ReactNode } from "react";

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
import { cn } from "@/lib/utils";

import { CrewSection } from "./crew-section";
import { PlacedObrasSection, UnplacedObrasSection } from "./obra-sections";
import { obraStatusLabel } from "./obra-status";

export type MapLayers = { obras: boolean; crew: boolean };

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
        "flex h-9 flex-1 items-center gap-2 rounded-md border px-2.5 text-sm font-medium transition-colors outline-none focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring/45",
        pressed
          ? "border-control-border bg-card text-foreground shadow-xs"
          : "border-transparent bg-muted text-muted-foreground"
      )}
    >
      <span className={cn("inline-flex", !pressed && "opacity-40")}>{swatch}</span>
      <span className="flex-1 text-left">{label}</span>
      {count === null ? null : <span className="text-xs tabular-nums text-muted-foreground">{count}</span>}
      <Icon className="size-4 text-muted-foreground" />
    </button>
  );
}

/**
 * Painel ao lado do mapa: camadas, busca e filtro das obras, a lista das obras
 * no mapa, as que ainda não têm posição e, para quem vê o ponto, a equipe em
 * serviço.
 */
export function MapaPanel({
  loading,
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
  locatableCount,
  crew,
  now,
  showsLive,
  crewCountByObra,
  canEdit,
  placingId,
  locating,
  onFocusObra,
  onFocusPerson,
  onStartPlacing,
  onLocateByAddress,
}: {
  /** As obras ainda não chegaram. */
  loading: boolean;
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
  /** Obras sem posição que têm endereço (o que "Localizar pelo endereço" busca). */
  locatableCount: number;
  /** Em serviço agora; `null` para quem não vê o ponto, `undefined` carregando. */
  crew: CrewMember[] | null | undefined;
  /** O "agora" que envelhece as posições em tempo real. */
  now: number;
  /** Quem olha vê a localização em serviço da equipe. */
  showsLive: boolean;
  crewCountByObra: Map<string, number> | null;
  canEdit: boolean;
  placingId: string | null;
  locating: boolean;
  onFocusObra: (obra: PlacedObra) => void;
  onFocusPerson: (person: LocatedCrewMember) => void;
  onStartPlacing: (obra: ObraPin) => void;
  onLocateByAddress: () => void;
}) {
  const filtered = search.trim() !== "" || status !== "all";
  const nothingPlaced = !loading && totalPlaced === 0;

  const placedSection = (
    <PlacedObrasSection
      obras={placed}
      filtered={filtered}
      crewCountByObra={crewCountByObra}
      onFocus={onFocusObra}
    />
  );
  const unplacedSection =
    unplaced.length > 0 ? (
      <UnplacedObrasSection
        obras={unplaced}
        prominent={nothingPlaced && !filtered}
        locatableCount={locatableCount}
        canEdit={canEdit}
        placingId={placingId}
        locating={locating}
        onStartPlacing={onStartPlacing}
        onLocateByAddress={onLocateByAddress}
      />
    ) : null;

  return (
    <div className="flex h-full flex-col overflow-hidden rounded-xl border border-border bg-card">
      <div className="space-y-2.5 border-b border-border p-3">
        <div className="flex gap-2">
          <LayerToggle
            label="Obras"
            count={loading ? null : totalPlaced}
            pressed={layers.obras}
            swatch={<span className="size-3 rounded-[3px] bg-[#1d4ed8]" />}
            onToggle={() => onToggleLayer("obras")}
          />
          {crew !== null ? (
            <LayerToggle
              label="Equipe"
              count={crew?.length ?? null}
              pressed={layers.crew}
              swatch={<span className="size-3 rounded-full bg-[#16a34a]" />}
              onToggle={() => onToggleLayer("crew")}
            />
          ) : null}
        </div>
        <div className="space-y-2">
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={search}
              onChange={(event) => onSearchChange(event.target.value)}
              placeholder="Buscar obra, cliente ou endereço"
              aria-label="Buscar obra"
              className="pr-8 pl-8"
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
            <SelectTrigger className="w-full text-left" aria-label="Status da obra">
              <SelectValue />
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
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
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
        ) : nothingPlaced ? (
          // Sem nenhum pin, o que há para fazer é localizar as obras.
          <>{unplacedSection}</>
        ) : (
          <>
            {placedSection}
            {unplacedSection}
          </>
        )}
        {crew !== null ? <CrewSection crew={crew} now={now} showsLive={showsLive} onFocus={onFocusPerson} /> : null}
      </div>
    </div>
  );
}
