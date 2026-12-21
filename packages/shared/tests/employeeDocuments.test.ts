import { describe, expect, it } from "vitest";
import { formatPis, isValidPis } from "../src/rh/employeeDocuments";

describe("PIS/PASEP", () => {
  it("confere o dígito verificador", () => {
    expect(isValidPis("120.53214.72-6")).toBe(true);
    expect(isValidPis("12053214726")).toBe(true);
    expect(isValidPis("120.53214.72-0")).toBe(false);
    expect(isValidPis("11111111111")).toBe(false);
    expect(isValidPis("1205321472")).toBe(false);
  });

  it("formata só os 11 dígitos", () => {
    expect(formatPis("12053214726")).toBe("120.53214.72-6");
    expect(formatPis("123")).toBe("123");
    expect(formatPis(null)).toBeNull();
  });
});
