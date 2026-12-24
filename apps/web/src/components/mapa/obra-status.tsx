import { PROJECT_STATUS_LABELS } from "@rlpapp/shared/whatsapp/labels";
import { obraStatusColor, type ObraPin } from "@/lib/mapa/obra-pins";
import { cn } from "@/lib/utils";

/** Rótulo do status da obra ("Sem status" quando a obra não tem). */
export function obraStatusLabel(status: string | null): string {
  if (status === null || status === "none") return "Sem status";
  return PROJECT_STATUS_LABELS[status] ?? status;
}

/**
 * Plaquinha da obra nas listas: a mesma do pin do mapa, na cor do status e com
 * o número da obra. `outlined` é a obra que ainda não está no mapa.
 */
export function ObraPlate({
  obra,
  outlined = false,
}: {
  obra: Pick<ObraPin, "status" | "legacyNumber">;
  outlined?: boolean;
}) {
  const color = obraStatusColor(obra.status);
  return (
    <span
      aria-hidden
      className={cn(
        "inline-flex h-5 min-w-8 shrink-0 items-center justify-center rounded-[5px] border px-1 text-[10px] leading-none font-bold tabular-nums",
        outlined ? "border-dashed bg-card" : "border-transparent text-white"
      )}
      style={outlined ? { borderColor: color, color } : { backgroundColor: color }}
    >
      {obra.legacyNumber ?? (
        <span
          className="size-1.5 rounded-[1px]"
          style={{ backgroundColor: outlined ? color : "#fff" }}
        />
      )}
    </span>
  );
}
