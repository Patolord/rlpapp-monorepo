import { describe, expect, it } from "vitest";
import { formatNumber } from "./numberFormat";

// the formats xlsxBudgetWriter.ts writes
const PRICE = '#,##0.00;[Red]-#,##0.00;"-"';
const QTY = 'General;-General;"-"';
const FACTOR = '0.00;-0.00;"-"';
const ACCOUNTING = '_(* #,##0.00_);_(* (#,##0.00);_(* "-"??_);_(@_)';
const MONEY = '_-"R$" * #,##0.00_-;-"R$" * #,##0.00_-;_-"R$" * "-"??_-;_-@_-';

describe("number formats of the preview", () => {
  it("prints prices with Brazilian separators, red negatives and a dash for zero", () => {
    expect(formatNumber(18750, PRICE)).toEqual({ text: "18.750,00" });
    expect(formatNumber(-1234.5, PRICE)).toEqual({ text: "-1.234,50", color: "#ff0000" });
    expect(formatNumber(0, PRICE).text).toBe("-");
  });

  it("prints quantities and factors", () => {
    expect(formatNumber(120, QTY).text).toBe("120");
    expect(formatNumber(12.5, QTY).text).toBe("12,5");
    expect(formatNumber(0, QTY).text).toBe("-");
    expect(formatNumber(1.42, FACTOR).text).toBe("1,42");
    expect(formatNumber(1.42, "0%").text).toBe("142%");
    expect(formatNumber(1.155, "0.00").text).toBe("1,16");
  });

  it("splits accounting formats at the fill: the symbol left, the number right", () => {
    expect(formatNumber(38954.99, ACCOUNTING)).toEqual({ text: "38.954,99 " });
    expect(formatNumber(-10, ACCOUNTING).text).toBe("(10,00)");
    expect(formatNumber(0, ACCOUNTING).text.trim()).toBe("-");
    expect(formatNumber(55316.09, MONEY)).toEqual({ prefix: " R$ ", text: "55.316,09 " });
    expect(formatNumber(0, MONEY).prefix?.trim()).toBe("R$");
  });

  it("falls back to General", () => {
    expect(formatNumber(1 / 3, undefined).text).toBe("0,3333333333");
    expect(formatNumber(-7, undefined).text).toBe("-7");
  });
});
