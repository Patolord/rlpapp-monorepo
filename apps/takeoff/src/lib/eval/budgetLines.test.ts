import { describe, expect, it } from "vitest";
import { lineFeatures, lineSimilarity, MATCH_SCORE, sameWord, unitClass } from "./budgetLines";

const sim = (a: string, b: string) => lineSimilarity(lineFeatures(a), lineFeatures(b));
const same = (a: string, b: string) => (sim(a, b) ?? 0) >= MATCH_SCORE;

describe("unitClass", () => {
  it("puts the units a budget uses into the kind of quantity they count", () => {
    expect(["pç", "pc", "cj", "vb", "UN"].map(unitClass)).toEqual(Array(5).fill("count"));
    expect(["m", "mt", "ML"].map(unitClass)).toEqual(Array(3).fill("length"));
    expect(unitClass("kg")).toBe("weight");
    expect(unitClass("m²")).toBe("area");
    expect(unitClass("")).toBe("other");
  });
});

describe("lineFeatures", () => {
  it("reads the sizes that name a line", () => {
    expect(lineFeatures("Grelha de Insuflamento dim. 510x510mm").strong).toEqual(["510x510"]);
    expect(lineFeatures("Veneziana 150x350mm").strong).toEqual(["350x150"]);
    expect(lineFeatures("Colarinho Ø100mm S/ Reg.").strong).toEqual(["d100"]);
    expect(lineFeatures("Flexivel diam 200 mm Isolado").strong).toEqual(["d200"]);
    expect(lineFeatures('Cobre de 3/8"').strong).toEqual(["3/8"]);
    expect(lineFeatures('Joelho de Cobre — 1 1/4"').strong).toEqual(["1 1/4"]);
    expect(lineFeatures("Split Hi Wall 9.000 Btu/h").strong).toEqual(["9000btu"]);
    expect(lineFeatures("Cabo PP 3 x 2,5mm²").strong).toEqual(["3x2.5"]);
  });

  it("keeps the other numbers as detail and codes as words", () => {
    const fan = lineFeatures("Ventilador CLD-630, vazão 20.000 m³/h - 12,5 cv");
    // read as the word the catalog has for a fan
    expect(fan.family).toBe("exaustor");
    expect(fan.weak).toEqual(["630", "20000m3/h", "12.5cv"]);
    expect(lineFeatures("R140").tokens).toEqual(["r140"]);
    expect(lineFeatures('Isolamento de 1/4" - Espessura 09 mm').weak).toEqual(["9mm"]);
  });

  it("writes abbreviations out, drops the estimator's sums and puts words in the singular", () => {
    expect(lineFeatures("Colarinho Ø100mm S/ Reg.").tokens).toEqual([
      "colarinho",
      "sem",
      "registro",
    ]);
    expect(lineFeatures("Dutos Flexíveis Ø125mm").tokens).toEqual(["duto", "flexivel"]);
    const cable = lineFeatures("Cabo 2 x 1,5mm² [(Componentes x 12 m) + 10%]");
    expect(cable.strong).toEqual(["2x1.5"]);
    expect(cable.weak).toEqual([]);
  });
});

describe("sameWord", () => {
  it("takes another ending or a letter off, not a word inside a longer one", () => {
    expect(sameWord("condensador", "condensadora")).toBe(true);
    expect(sameWord("refinet", "refnet")).toBe(true);
    expect(sameWord("filbox", "fillbox")).toBe(true);
    expect(sameWord("split", "splitvent")).toBe(false);
    expect(sameWord("cabo", "caixa")).toBe(false);
  });
});

describe("lineSimilarity", () => {
  it("pairs a person's line with the catalog's name for the same thing", () => {
    expect(same("Colarinho Ø100mm S/ Reg.", "Colarinho sem Registro — Ø100mm")).toBe(true);
    expect(same("Dutos Flexíveis Ø125mm", "Duto Flexível — Ø125mm")).toBe(true);
    expect(same("Exaustor SICFLUX modelo SONORA 11", "Exaustor — Sicflux SONORA 11")).toBe(true);
    expect(same('Cobre de 3/8"', 'Tubo de Cobre — 3/8" - Flexível - Parede fina 1/32"')).toBe(true);
    expect(same('Refinet / Multikit / "Y"', "Derivação de Cobre — Refnet / Multikit / Y")).toBe(
      true,
    );
    expect(
      same("TIMER", "Timer — temporizador para ventilador/exaustor; modelo não informado"),
    ).toBe(true);
    expect(
      same(
        "Veneziana p/ Descarga de Ar c/ Tela e Pintura Branca dim. 1000x1000mm",
        "Veneziana para Descarga de Ar — Branca, Com tela, 1000x1000mm",
      ),
    ).toBe(true);
  });

  it("pairs a fan the estimator calls ventilador with the catalog's exaustor of that model", () => {
    const fan = "Ventilador Axial/Centrifugo Marca modelo: MAXX S 125 (220V)";
    expect(same(fan, "Exaustor — Fabricante MAXX 125 220V")).toBe(true);
    // the model still has to be the same one
    const right = sim(fan, "Exaustor — Fabricante MAXX 125 220V") ?? 0;
    const other = sim(fan, "Exaustor — Fabricante MAXX 200 220V") ?? 0;
    expect(right).toBeGreaterThan(other);
    expect(same(fan, "Exaustor — Fabricante SONORA 11")).toBe(false);
  });

  it("never pairs lines of another size", () => {
    expect(sim("Colarinho Ø100mm S/ Reg.", "Colarinho sem Registro — Ø125mm")).toBeNull();
    expect(sim("Grelha 510x510mm", "Grelha 400x200mm")).toBeNull();
    expect(sim('Cobre de 3/8"', 'Tubo de Cobre — 5/8"')).toBeNull();
  });

  it("does not pair another model of the same family, nor words that only look alike", () => {
    expect(same("Exaustor SICFLUX modelo SONORA 11", "Exaustor — Sicflux MAXX 100 220V")).toBe(
      false,
    );
    expect(same("Split Hi Wall 9.000 Btu/h", "Splitvent")).toBe(false);
    expect(sim("Caixa de espera da Evaporadora", "Timer")).toBeNull();
  });

  it("scores the plain name above the one with more to it", () => {
    const ref = "Dutos Flexíveis Ø125mm";
    const plain = sim(ref, "Duto Flexível — Ø125mm") ?? 0;
    const insulated =
      sim(ref, 'Duto Flexível de Alumínio Isolado — 5" (Ø125mm nominal) - Isolamento 25,4mm') ?? 0;
    expect(plain).toBeGreaterThan(insulated);
  });
});
