import { divIcon, type DivIcon } from "leaflet";

// Pin da obra: uma plaquinha com o número da obra e uma ponta no local exato.
// É quadrada de propósito, para não se confundir com os pontos redondos das
// pessoas, e é desenhada em HTML (sem as imagens do ícone padrão do Leaflet).

const BODY_HEIGHT = 24;
const TIP_SIZE = 10;
const HEIGHT = BODY_HEIGHT + TIP_SIZE;
const MIN_WIDTH = 30;

const icons = new Map<string, DivIcon>();

/** Ícone do pin na cor do status; `number` é o número da obra, quando ela tem. */
export function obraPinIcon(color: string, number: number | null): DivIcon {
  const key = `${color}|${number ?? ""}`;
  const cached = icons.get(key);
  if (cached) return cached;

  const label = number === null ? "" : String(number);
  const width = Math.max(MIN_WIDTH, 14 + label.length * 7);
  const content = label
    ? label
    : '<span style="display:inline-block;width:8px;height:8px;border-radius:2px;background:#fff;vertical-align:middle;margin-top:-2px"></span>';
  const icon = divIcon({
    className: "",
    iconSize: [width, HEIGHT],
    iconAnchor: [width / 2, HEIGHT],
    popupAnchor: [0, -HEIGHT + 4],
    html:
      `<div style="position:relative;width:${width}px;height:${HEIGHT}px;filter:drop-shadow(0 1px 2px rgba(15,23,42,.45))">` +
      `<div style="position:absolute;left:50%;bottom:2px;width:${TIP_SIZE}px;height:${TIP_SIZE}px;background:${color};border:2px solid #fff;border-radius:1px;transform:translateX(-50%) rotate(45deg)"></div>` +
      `<div style="position:relative;box-sizing:border-box;height:${BODY_HEIGHT}px;border:2px solid #fff;border-radius:6px;background:${color};color:#fff;font:700 11px/20px ui-sans-serif,system-ui,sans-serif;font-variant-numeric:tabular-nums;text-align:center;letter-spacing:.01em">${content}</div>` +
      `</div>`,
  });
  icons.set(key, icon);
  return icon;
}
