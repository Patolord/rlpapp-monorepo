import { cn } from "@/lib/utils";

/**
 * O desenho de um `DotMarker` em miniatura, para legendas e listas: posição em
 * tempo real (anel), em tempo real mas antiga (anel tracejado, esmaecida) ou
 * pontual, de uma marcação de ponto (só o ponto).
 */
export function PositionSwatch({
  kind,
  color,
  className,
}: {
  kind: "live" | "stale" | "punch";
  color: string;
  className?: string;
}) {
  return (
    <svg
      viewBox="0 0 16 16"
      aria-hidden="true"
      className={cn("size-3.5 shrink-0", className)}
    >
      {kind === "punch" ? null : (
        <circle
          cx="8"
          cy="8"
          r="7"
          fill={color}
          fillOpacity={kind === "stale" ? 0.06 : 0.25}
          stroke={color}
          strokeWidth={kind === "stale" ? 1.25 : 1.5}
          strokeOpacity={kind === "stale" ? 0.6 : 1}
          strokeDasharray={kind === "stale" ? "2 2.4" : undefined}
        />
      )}
      <circle
        cx="8"
        cy="8"
        r={kind === "punch" ? 4.5 : 3.5}
        fill={color}
        fillOpacity={kind === "stale" ? 0.45 : 0.95}
      />
    </svg>
  );
}
