import { describe, expect, test } from "vitest";
import {
  normalizeTemplateValue,
  renderTemplate,
  templateLabel,
  templateVariables,
} from "../src/whatsapp/templates";

describe("Modelos do WhatsApp", () => {
  test("lista as variáveis na ordem, sem repetir", () => {
    expect(templateVariables("Olá, {{cliente}}. Dia {{ data }}, {{cliente}}.")).toEqual([
      "cliente",
      "data",
    ]);
    expect(templateVariables("Sem variável.")).toEqual([]);
  });

  test("preenche o texto e mantém à vista o que falta", () => {
    expect(renderTemplate("Olá, {{1}}. Dia {{2}}.", { "1": " Ana\nLima ", "2": "  " })).toBe(
      "Olá, Ana Lima. Dia {{2}}."
    );
    expect(renderTemplate("Olá, {{toString}}.", {})).toBe("Olá, {{toString}}.");
  });

  test("limpa espaços que a Meta recusa", () => {
    expect(normalizeTemplateValue("a\t b\n\nc")).toBe("a b c");
  });

  test("dá nome legível ao modelo e ao campo", () => {
    expect(templateLabel("aviso_de_visita")).toBe("Aviso de visita");
    expect(templateLabel("2")).toBe("Campo 2");
  });
});
