/**
 * How the eval's reports write a number (pt-BR): a share that may have nothing to judge, a
 * change in points, a quantity, a duration.
 */

/** A share as a percentage; "—" when there was nothing to judge. */
export const pct = (v: number | null): string => (v === null ? "—" : `${(v * 100).toFixed(0)}%`);

export const signedPct = (v: number | null): string =>
  v === null ? "—" : `${v > 0 ? "+" : ""}${(v * 100).toFixed(0)}%`;

/** A change of a share, in percentage points: "+2 pt", "−1 pt", "0 pt". */
export function points(v: number | null): string {
  if (v === null) return "—";
  const pt = Math.round(v * 100);
  return `${pt > 0 ? "+" : pt < 0 ? "−" : ""}${Math.abs(pt)} pt`;
}

export const qty = (v: number): string =>
  Number.isInteger(v) ? String(v) : v.toLocaleString("pt-BR", { maximumFractionDigits: 2 });

export function formatDuration(ms: number): string {
  const sec = Math.max(0, Math.round(ms / 1000));
  if (sec < 60) return `${sec}s`;
  const min = Math.floor(sec / 60);
  const rem = sec % 60;
  return `${min}m ${rem}s`;
}
