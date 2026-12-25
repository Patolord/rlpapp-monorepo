import { expect, test } from "vitest";

import { formatSigned, formatVariance } from "./variance";

const plain = (text: string) => text.replace(/\s/g, " ");

test("a diferença diz se o lucro caiu ou subiu", () => {
  expect(plain(formatVariance(-500_000))).toBe("R$ 5.000,00 a menos que o orçado");
  expect(plain(formatVariance(500_000))).toBe("R$ 5.000,00 a mais que o orçado");
  expect(formatVariance(0)).toBe("igual ao orçado");
  expect(plain(formatSigned(-1))).toBe("−R$ 0,01");
});
