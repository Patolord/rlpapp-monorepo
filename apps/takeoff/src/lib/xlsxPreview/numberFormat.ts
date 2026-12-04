/**
 * A number as Excel shows it with a cell's number format, in a Brazilian Excel (decimal comma,
 * thousands dot). Reads the format codes the workbooks use rather than a fixed list: sections
 * for positive;negative;zero, quoted and escaped literals, `_x` spacing, the `*x` fill of
 * accounting formats (what stands before it goes to the left edge of the cell), `[Red]`-style
 * colours, `General`, digit placeholders `0 # ?` with thousands and decimals, and `%`.
 */

export interface FormattedNumber {
  /** What the format puts against the left edge (before a `*` fill), e.g. "R$" in accounting. */
  prefix?: string;
  text: string;
  /** CSS colour from a `[Red]`-style section; the cell's font colour otherwise. */
  color?: string;
}

const COLORS: Record<string, string> = {
  red: "#ff0000",
  blue: "#0000ff",
  green: "#00a000",
  black: "#000000",
  white: "#ffffff",
  yellow: "#ffff00",
  magenta: "#ff00ff",
  cyan: "#00ffff",
};

/** Split on `;` outside quotes and brackets. */
function sections(format: string): string[] {
  const out: string[] = [];
  let cur = "";
  let quoted = false;
  let bracket = false;
  for (let i = 0; i < format.length; i++) {
    const ch = format[i];
    if (ch === "\\" && !quoted) {
      cur += ch + (format[i + 1] ?? "");
      i += 1;
      continue;
    }
    if (ch === '"') quoted = !quoted;
    else if (!quoted && ch === "[") bracket = true;
    else if (!quoted && ch === "]") bracket = false;
    if (ch === ";" && !quoted && !bracket) {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  out.push(cur);
  return out;
}

function group(int: string): string {
  return int.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
}

/** Excel's General: up to 10 significant digits, no grouping. */
export function generalNumber(v: number): string {
  if (!Number.isFinite(v)) return "#NÚM!";
  if (Number.isInteger(v) && Math.abs(v) < 1e11) return String(v);
  const abs = Math.abs(v);
  if (abs !== 0 && (abs >= 1e11 || abs < 1e-9)) {
    return v.toExponential(5).replace(".", ",").replace("e", "E").replace(/E\+?/, "E+");
  }
  return String(Number(v.toPrecision(10))).replace(".", ",");
}

/** A run of digit placeholders (`#,##0.00`, `0%`, `??`) applied to a non-negative number. */
function digits(pattern: string, v: number): string {
  const percent = pattern.includes("%");
  const body = pattern.replace(/%/g, "");
  const dot = body.indexOf(".");
  const intPart = dot === -1 ? body : body.slice(0, dot);
  const decPart = dot === -1 ? "" : body.slice(dot + 1);
  const grouped = intPart.includes(",");
  const placeholders = (s: string) => s.replace(/[^0#?]/g, "");
  const intPh = placeholders(intPart);
  const decPh = placeholders(decPart);
  // trailing commas scale by thousands (`#,##0,`): not used by the workbooks, but cheap
  const scale = /,+$/.exec(intPart)?.[0].length ?? 0;

  let x = (percent ? v * 100 : v) / 1000 ** scale;
  const decimals = decPh.length;
  const f = 10 ** decimals;
  x = Math.round(x * f + x * f * Number.EPSILON * 4) / f;
  const [i, d = ""] = x.toFixed(decimals).split(".");

  const minInt = (intPh.match(/0/g) ?? []).length;
  let intText = i === "0" && minInt === 0 ? "" : i.padStart(minInt, "0");
  if (grouped) intText = group(intText);
  if (intText === "" && intPh.length > 0 && decimals === 0) {
    // only `?` or `#` placeholders and nothing to show: `?` keeps the width with spaces
    intText = intPh.replace(/#/g, "").replace(/[0?]/g, " ");
  }

  // `#` decimals drop trailing zeros, `?` turn them into spaces
  let decText = "";
  for (let k = 0; k < decPh.length; k++) decText += d[k] ?? "0";
  for (let k = decPh.length - 1; k >= 0 && decText[k] === "0" && decPh[k] !== "0"; k--) {
    decText = `${decText.slice(0, k)}${decPh[k] === "?" ? " " : ""}${decText.slice(k + 1)}`;
  }
  const decShown = decPh.length > 0 ? `,${decText}` : dot !== -1 ? "," : "";
  return `${intText}${decShown}${percent ? "%" : ""}`;
}

function renderSection(section: string, v: number): FormattedNumber {
  let text = "";
  let prefix: string | undefined;
  let color: string | undefined;
  let i = 0;
  while (i < section.length) {
    const ch = section[i];
    if (ch === '"') {
      const end = section.indexOf('"', i + 1);
      text += section.slice(i + 1, end === -1 ? undefined : end);
      i = end === -1 ? section.length : end + 1;
    } else if (ch === "\\") {
      text += section[i + 1] ?? "";
      i += 2;
    } else if (ch === "_") {
      text += " ";
      i += 2;
    } else if (ch === "*") {
      prefix = (prefix ?? "") + text;
      text = "";
      i += 2;
    } else if (ch === "[") {
      const end = section.indexOf("]", i);
      const tag = section.slice(i + 1, end === -1 ? undefined : end).toLowerCase();
      if (COLORS[tag]) color = COLORS[tag];
      i = end === -1 ? section.length : end + 1;
    } else if (section.slice(i, i + 7).toLowerCase() === "general") {
      text += generalNumber(v);
      i += 7;
    } else if ("0#?.,%".includes(ch)) {
      let j = i;
      while (j < section.length && "0#?.,%".includes(section[j])) j++;
      const run = section.slice(i, j);
      // a lone comma or dot between literals is text, not a number
      text += /[0#?]/.test(run) ? digits(run, v) : run;
      i = j;
    } else if (ch === "@") {
      i += 1;
    } else {
      text += ch;
      i += 1;
    }
  }
  // a fill with only spacing before it (`_(* 0`) leaves nothing to pin to the left edge
  return { prefix: prefix?.trim() ? prefix : undefined, text, color };
}

/** `value` formatted by the Excel number format code (General when there is none). */
export function formatNumber(value: number, format: string | undefined): FormattedNumber {
  const code = format?.trim() || "General";
  const parts = sections(code);
  if (parts.length >= 3 && value === 0) return renderSection(parts[2], 0);
  if (value < 0 && parts.length >= 2) return renderSection(parts[1], -value);
  const shown = renderSection(parts[0], Math.abs(value));
  if (value < 0) {
    // a single section shows the sign itself
    return { ...shown, text: `-${shown.text}` };
  }
  return shown;
}
