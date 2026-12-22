import { formatServiceOrderNumber } from "@rlpapp/shared/manutencao/serviceOrders";
import { Link } from "@tanstack/react-router";
import { ArrowUpRight, MapPin } from "lucide-react";

import { Button, buttonVariants } from "@/components/ui/button";
import { OBRA_DETAIL_PATH, obraDetailParams } from "@/lib/engenharia/obra-paths";
import type { CrewMember } from "@/lib/mapa/crew";
import {
  addressActionLabel,
  obraStatusColor,
  POSITION_SOURCE_LABEL,
  type PlacedObra,
} from "@/lib/mapa/obra-pins";
import type { VisitPin } from "@/lib/mapa/visits";
import { describePosition } from "@/lib/rh/live-location";
import { formatTime, LIVE_STATUS_COLOR, LIVE_STATUS_LABEL } from "@/lib/rh/time-clock";
import { cn } from "@/lib/utils";

import { obraStatusLabel } from "./obra-status";
import { QuietAction } from "./quiet-action";
import { visitTimes } from "./visit-section";

// O CSS do Leaflet define fonte e cor de link para tudo dentro do mapa; os
// popups voltam à fonte do app (`font-sans`) e os links forçam a cor (`!`).

/** Conteúdo do popup de uma obra no mapa. */
export function ObraPopup({
  obra,
  crew,
  canEdit,
  onEditAddress,
  onAdjust,
  onResetToAddress,
}: {
  obra: PlacedObra;
  /** Quem está em serviço nesta obra agora; `null` para quem não vê o ponto. */
  crew: CrewMember[] | null;
  canEdit: boolean;
  /** Abre o diálogo de digitar o endereço (o caminho principal de correção). */
  onEditAddress: () => void;
  /** Entra no modo de marcar a posição com um clique no mapa. */
  onAdjust: () => void;
  onResetToAddress: () => void;
}) {
  const details = [
    obra.legacyNumber === null ? null : `Obra nº ${obra.legacyNumber}`,
    obra.customerName,
  ].filter(Boolean);
  return (
    <div className="w-60 space-y-2.5 font-sans text-[13px] leading-snug text-foreground">
      <div className="space-y-0.5">
        <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
          <span
            className="size-2.5 shrink-0 rounded-[3px]"
            style={{ backgroundColor: obraStatusColor(obra.status) }}
          />
          {obraStatusLabel(obra.status)}
        </div>
        <div className="text-[15px] font-semibold leading-tight">{obra.name}</div>
        {details.length > 0 ? <div className="text-muted-foreground">{details.join(" · ")}</div> : null}
      </div>

      <div className="space-y-0.5">
        {obra.address ? <div>{obra.address}</div> : null}
        <div className="flex items-center gap-1 text-xs text-muted-foreground">
          <MapPin className="size-3 shrink-0" />
          {obra.positionSource ? POSITION_SOURCE_LABEL[obra.positionSource] : null}
        </div>
        {obra.positionApproximate ? (
          <div className="mt-1.5 rounded-md bg-amber-50 px-2 py-1.5 text-xs text-amber-900">
            Posição aproximada: a busca achou a rua, não o número.
          </div>
        ) : null}
      </div>

      {crew !== null ? (
        <div className="space-y-1 border-t border-border pt-2">
          <div className="text-xs font-semibold">
            {crew.length === 0 ? "Ninguém em serviço aqui agora" : `Em serviço aqui agora (${crew.length})`}
          </div>
          {crew.length > 0 ? (
            <ul className="max-h-32 space-y-0.5 overflow-y-auto">
              {crew.map((person) => (
                <li key={person.userId} className="flex items-baseline gap-1.5">
                  <span
                    className="size-2 shrink-0 translate-y-[-1px] rounded-full"
                    style={{ backgroundColor: LIVE_STATUS_COLOR[person.status] }}
                  />
                  <span className="min-w-0 flex-1 truncate">{person.name}</span>
                  <span className="shrink-0 text-xs text-muted-foreground">
                    {LIVE_STATUS_LABEL[person.status]} · {formatTime(person.since)}
                  </span>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      <div className="space-y-2 border-t border-border pt-2.5">
        <div className="flex flex-wrap gap-1.5">
          <Link
            to={OBRA_DETAIL_PATH}
            params={obraDetailParams(obra.slug)}
            className={cn(buttonVariants({ size: "xs" }), "text-primary-foreground!")}
          >
            Abrir obra
            <ArrowUpRight />
          </Link>
          {canEdit ? (
            <Button size="xs" variant="outline" onClick={onEditAddress}>
              {addressActionLabel(obra)}
            </Button>
          ) : null}
        </div>
        {canEdit ? (
          // O caminho discreto: mexer no pin à mão, para quando o endereço não basta.
          <div className="flex flex-col items-start gap-1">
            <QuietAction onClick={onAdjust}>Corrigir posição no mapa</QuietAction>
            {obra.positionSource === "manual" ? (
              <QuietAction onClick={onResetToAddress}>Voltar à posição do endereço</QuietAction>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}

/** Conteúdo do popup de uma pessoa em serviço (sem foto, de propósito). */
export function PersonPopup({ person, now }: { person: CrewMember; now: number }) {
  const position = describePosition(person, now);
  return (
    <div className="w-48 space-y-1.5 font-sans text-[13px] leading-snug text-foreground">
      <div className="text-[15px] font-semibold leading-tight">{person.name}</div>
      <div className="flex items-center gap-1.5">
        <span
          className="size-2.5 shrink-0 rounded-full"
          style={{ backgroundColor: LIVE_STATUS_COLOR[person.status] }}
        />
        {LIVE_STATUS_LABEL[person.status]} desde {formatTime(person.since)}
      </div>
      <div className="text-muted-foreground">
        {person.projectName ?? "Sem obra identificada"}
        {person.locationExact ? null : " · marcação fora da cerca"}
      </div>
      {position?.source === "live" ? (
        <div className="space-y-0.5 border-t border-border pt-1.5 text-xs">
          <div
            className={cn(
              "font-semibold",
              position.age === "stale" ? "text-amber-700" : "text-foreground"
            )}
          >
            {position.label}
          </div>
          <div className="text-muted-foreground">
            {position.age === "stale"
              ? "O app não atualiza a posição desde então."
              : "Localização em serviço, enviada pelo app."}
            {position.accuracy ? ` Com ${position.accuracy}.` : null}
          </div>
        </div>
      ) : position ? (
        <div className="space-y-0.5 border-t border-border pt-1.5 text-xs">
          <div className="font-semibold text-foreground">{position.label}</div>
          <div className="text-muted-foreground">A posição é a do momento da marcação.</div>
        </div>
      ) : null}
    </div>
  );
}

/** Conteúdo do popup de um check-in de OS. */
export function VisitPopup({ visit }: { visit: VisitPin }) {
  return (
    <div className="w-52 space-y-1.5 font-sans text-[13px] leading-snug text-foreground">
      <div className="text-[15px] font-semibold leading-tight">{visit.customerName}</div>
      <div>{visit.technicianName ?? "Sem técnico"}</div>
      <div className="text-muted-foreground">{visitTimes(visit)}</div>
      <Link
        to="/engenharia/ordens-servico/$orderId"
        params={{ orderId: visit.orderId }}
        className="font-medium text-primary!"
      >
        Abrir {formatServiceOrderNumber(visit.number)}
      </Link>
    </div>
  );
}
