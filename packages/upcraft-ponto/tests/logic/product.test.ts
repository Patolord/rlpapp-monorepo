import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { PRODUCT_NAME, PRODUCT_VERSION } from "../../src/logic/product";
import { PTRP_NAME, PTRP_VERSION } from "../../src/logic/repFiles";

const manifest = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as {
  version: string;
};

describe("identidade do produto", () => {
  test("a versão do Upcraft Time REP-P é a do package.json", () => {
    expect(PRODUCT_VERSION).toBe(manifest.version);
  });

  test("o registro 08 do AEJ identifica o Upcraft Time REP-P", () => {
    expect(PTRP_NAME).toBe(PRODUCT_NAME);
    expect(PTRP_VERSION).toBe(PRODUCT_VERSION);
    expect(PRODUCT_NAME).toBe("Upcraft Time REP-P");
  });
});
