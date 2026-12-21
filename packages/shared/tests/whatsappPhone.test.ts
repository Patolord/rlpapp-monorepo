import { describe, expect, test } from "vitest";
import {
  brazilianPhoneKeys,
  canonicalBrazilianPhone,
  digitsOnly,
  nationalBrazilianDigits,
  phoneNumbersIn,
  phonesMatch,
} from "../src/whatsapp/phone";

describe("telefone brasileiro", () => {
  test("tira pontuação e o +", () => {
    expect(digitsOnly("+55 (11) 98578-2307")).toBe("5511985782307");
  });

  test("aceita +55, DDD e o 9º dígito", () => {
    expect(nationalBrazilianDigits("+55 11 98578-2307")).toBe("11985782307");
    expect(nationalBrazilianDigits("11985782307")).toBe("11985782307");
    expect(canonicalBrazilianPhone("(11) 98578-2307")).toBe("5511985782307");
  });

  test("completa o 9º dígito no celular de 10 dígitos", () => {
    expect(canonicalBrazilianPhone("1185782307")).toBe("5511985782307");
    expect(brazilianPhoneKeys("1185782307")).toEqual(
      expect.arrayContaining(["1185782307", "11985782307", "5511985782307"])
    );
  });

  test("compara o mesmo número em formatos diferentes", () => {
    expect(phonesMatch("+55 11 98578-2307", "11985782307")).toBe(true);
    expect(phonesMatch("5511985782307", "(11) 8578-2307")).toBe(true);
    expect(phonesMatch("11985782307", "11983995655")).toBe(false);
    expect(phonesMatch("", "11985782307")).toBe(false);
  });

  test("fixo nunca ganha nem perde o 9º dígito", () => {
    expect(canonicalBrazilianPhone("(11) 3234-5678")).toBe("551132345678");
    expect(phonesMatch("(11) 3234-5678", "+55 11 93234-5678")).toBe(false);
    expect(phonesMatch("(11) 5555-1234", "11955551234")).toBe(false);
    expect(brazilianPhoneKeys("+55 11 93234-5678")).not.toContain("1132345678");
  });

  test("número com outro código de país não vira brasileiro", () => {
    expect(nationalBrazilianDigits("+79991234567")).toBeNull();
    expect(phonesMatch("+79991234567", "+5579991234567")).toBe(false);
    expect(phonesMatch("+79991234567", "79991234567")).toBe(false);
    expect(phonesMatch("+1 (415) 555-0100", "0014155550100")).toBe(true);
    expect(phonesMatch("79991234567", "+55 79 99123-4567")).toBe(true);
  });

  test("acha cada número de um campo com mais de um ou com ramal", () => {
    expect(phoneNumbersIn("(11) 3333-4444 / 98578-2307")).toEqual([
      "(11) 3333-4444",
      "11985782307",
    ]);
    expect(phonesMatch("(11) 3333-4444 / 98578-2307", "+5511985782307")).toBe(true);
    expect(phonesMatch("11 3333-4444 e 11 98578-2307", "11985782307")).toBe(true);
    expect(phonesMatch("(11) 3234-5678 ramal 12", "551132345678")).toBe(true);
    expect(phonesMatch("(11) 3234-5678 r. 12", "+55 11 3234-5678")).toBe(true);
    expect(phonesMatch("(11) 3333-4444; (21) 98888-7777", "11988887777")).toBe(false);
  });

  test("ignora 00 e o zero do DDD", () => {
    expect(nationalBrazilianDigits("005511985782307")).toBe("11985782307");
    expect(nationalBrazilianDigits("011985782307")).toBe("11985782307");
  });
});
