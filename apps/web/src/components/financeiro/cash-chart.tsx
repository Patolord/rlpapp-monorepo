import { formatCurrency } from "@rlpapp/shared";
import { cashDayLabel } from "@rlpapp/shared/financeiro/cashflow";
import { useEffect, useRef, useState } from "react";

import { formatCompactCurrency } from "@/lib/diretoria/money";

import type { CashForecast } from "./cash";

const HEIGHT = 260;
const MARGIN = { top: 16, right: 12, bottom: 26, left: 68 };

/** Escala "redonda" com até seis linhas. */
function niceTicks(min: number, max: number): number[] {
  const raw = (max - min || 1) / 4;
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((factor) => factor * power).find((size) => size >= raw)!;
  const ticks: number[] = [];
  for (let tick = Math.floor(min / step) * step; tick < max + step; tick += step) ticks.push(tick);
  return ticks;
}

function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => setWidth(entry!.contentRect.width));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}

/** O saldo de cada dia, sem e com as medições previstas, contra o caixa mínimo. */
export function CashChart({
  points,
  minimumCents,
}: {
  points: CashForecast["points"];
  minimumCents: number;
}) {
  const [ref, width] = useWidth();
  const [hovered, setHovered] = useState<number | null>(null);
  const hasExpected = points.some((point) => point.withExpectedCents !== point.cents);

  const values = points.flatMap((point) => [point.cents, point.withExpectedCents]);
  const ticks = niceTicks(Math.min(0, minimumCents, ...values), Math.max(0, minimumCents, ...values));
  const low = ticks[0]!;
  const high = ticks.at(-1)!;
  const plotWidth = Math.max(0, width - MARGIN.left - MARGIN.right);
  const plotBottom = HEIGHT - MARGIN.bottom;
  const x = (index: number) => MARGIN.left + (index / (points.length - 1)) * plotWidth;
  const y = (cents: number) =>
    plotBottom - ((cents - low) / (high - low)) * (plotBottom - MARGIN.top);
  // Degraus: o saldo muda no dia do pagamento, não aos poucos.
  const path = (key: "cents" | "withExpectedCents") =>
    points
      .map((point, index) =>
        index === 0 ? `M${x(0)},${y(point[key])}` : `H${x(index)}V${y(point[key])}`
      )
      .join("");
  const months = points.flatMap((point, index) => (point.day.endsWith("-01") ? [index] : []));
  const active = hovered === null ? null : points[hovered];

  return (
    <div>
      <div className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-slate-600">
        <Legend label="Só o que é devido hoje" stroke="var(--primary)" />
        {hasExpected ? (
          <Legend label="Com as medições previstas" stroke="var(--status-neutral)" dash="5 4" />
        ) : null}
        <Legend label="Caixa mínimo" stroke="var(--status-danger)" dash="2 3" />
      </div>
      <div ref={ref} className="relative mt-3" style={{ height: HEIGHT }}>
        {width > 0 ? (
          <svg
            width={width}
            height={HEIGHT}
            role="img"
            aria-label="Saldo do caixa nos próximos 90 dias. Os valores estão na tabela por semana."
            onPointerMove={(event) => {
              const left = event.clientX - event.currentTarget.getBoundingClientRect().left;
              const index = Math.round(((left - MARGIN.left) / plotWidth) * (points.length - 1));
              setHovered(Math.min(points.length - 1, Math.max(0, index)));
            }}
            onPointerLeave={() => setHovered(null)}
          >
            {ticks.map((tick) => (
              <g key={tick}>
                <line
                  x1={MARGIN.left}
                  x2={width - MARGIN.right}
                  y1={y(tick)}
                  y2={y(tick)}
                  stroke={Math.abs(tick) < 1 ? "#94a3b8" : "#eef2f7"}
                />
                <text
                  x={MARGIN.left - 8}
                  y={y(tick) + 4}
                  textAnchor="end"
                  className="fill-slate-500 text-[11px] tabular-nums"
                >
                  {formatCompactCurrency(tick)}
                </text>
              </g>
            ))}
            {months.map((index) => (
              <text
                key={index}
                x={Math.min(x(index), width - 30)}
                y={HEIGHT - 6}
                className="fill-slate-500 text-[11px]"
              >
                {cashDayLabel(points[index]!.day)}
              </text>
            ))}
            {/* Abaixo do mínimo: a faixa que a linha não deveria tocar. */}
            <rect
              x={MARGIN.left}
              width={plotWidth}
              y={y(minimumCents)}
              height={Math.max(0, plotBottom - y(minimumCents))}
              fill="var(--status-danger)"
              opacity={0.05}
            />
            <line
              x1={MARGIN.left}
              x2={width - MARGIN.right}
              y1={y(minimumCents)}
              y2={y(minimumCents)}
              stroke="var(--status-danger)"
              strokeDasharray="2 3"
            />
            {hasExpected ? (
              <path
                d={path("withExpectedCents")}
                fill="none"
                stroke="var(--status-neutral)"
                strokeWidth={2}
                strokeDasharray="5 4"
              />
            ) : null}
            <path d={path("cents")} fill="none" stroke="var(--primary)" strokeWidth={2} />
            {active && hovered !== null ? (
              <g>
                <line
                  x1={x(hovered)}
                  x2={x(hovered)}
                  y1={MARGIN.top}
                  y2={plotBottom}
                  stroke="#94a3b8"
                />
                <circle
                  cx={x(hovered)}
                  cy={y(active.cents)}
                  r={4}
                  fill="var(--primary)"
                  stroke="white"
                  strokeWidth={2}
                />
              </g>
            ) : null}
          </svg>
        ) : null}
        {active && hovered !== null ? (
          <div
            className="pointer-events-none absolute top-2 z-10 w-52 rounded-lg border bg-white p-3 text-xs shadow-md"
            style={
              x(hovered) > width / 2
                ? { right: width - x(hovered) + 10 }
                : { left: x(hovered) + 10 }
            }
          >
            <p className="font-semibold text-slate-900">{cashDayLabel(active.day)}</p>
            <p className="mt-1 text-slate-500">Só o que é devido hoje</p>
            <p className="font-medium tabular-nums">{formatCurrency(active.cents)}</p>
            {hasExpected ? (
              <>
                <p className="mt-1 text-slate-500">Com as medições previstas</p>
                <p className="font-medium tabular-nums">
                  {formatCurrency(active.withExpectedCents)}
                </p>
              </>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}

function Legend({ label, stroke, dash }: { label: string; stroke: string; dash?: string }) {
  return (
    <span className="inline-flex items-center gap-2">
      <svg width={22} height={8} aria-hidden>
        <line x1={0} x2={22} y1={4} y2={4} stroke={stroke} strokeWidth={2} strokeDasharray={dash} />
      </svg>
      {label}
    </span>
  );
}
